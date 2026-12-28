import React, { useEffect } from 'react';
import { View, StyleSheet, Platform, ActivityIndicator } from 'react-native';
import { Stack, useRouter, useSegments, useRootNavigationState } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from '../src/contexts/ThemeContext';
import { ConnectionBanner } from '../src/components/ConnectionBanner';
import { AuthProvider, useAuth } from '../src/contexts/AuthContext';
import { BranchProvider } from '../src/contexts/BranchContext';
import { NotificationProvider } from '../src/contexts/NotificationContext';
import { NotificationOutlet } from '../src/components/NotificationHost';
import { getDatabase } from '../src/db/sqlite';
import { onUnauthorized } from '../src/api/client';
import { runAutomaticMobilePhotoCleanup } from '../src/services/photo-retention.service';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        // Never retry HTTP 401 Unauthorized errors
        if (error?.statusCode === 401 || error?.status === 401) {
          return false;
        }
        return failureCount < 2;
      },
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  },
});

export function ProtectedRoutes({
  children,
  isDbReady = true,
}: {
  children: React.ReactNode;
  isDbReady?: boolean;
}) {
  const { isAuthenticated, isLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const rootNavigationState = useRootNavigationState();

  // Cancel in-flight queries and remove cached queries on unauthorized without re-triggering fetches
  useEffect(() => {
    const unsubscribe = onUnauthorized(() => {
      queryClient.cancelQueries();
      queryClient.removeQueries();
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    // 1. Never attempt navigation before the root navigator state key exists
    if (!rootNavigationState?.key) return;

    // 2. Never attempt navigation while authentication state is loading
    if (isLoading) return;

    const inAuthGroup = segments[0] === '(auth)';
    const inProtectedGroup = segments[0] === '(tabs)';
    const isAtRoot = !segments[0] || (segments[0] as string) === 'index';

    if (!isAuthenticated) {
      // Unauthenticated: if at root or inside protected tabs, redirect to login
      if (isAtRoot || inProtectedGroup) {
        router.replace('/(auth)/login');
      }
    } else {
      // Authenticated: if at root or on login screen, redirect to main tabs
      if (isAtRoot || inAuthGroup) {
        router.replace('/(tabs)');
      }
    }
  }, [isLoading, isAuthenticated, segments, rootNavigationState?.key, router]);

  // Unconditionally render children so the root navigator (<Stack>) mounts on the first render
  return <>{children}</>;
}

function ThemedAppContainer() {
  const { colors } = useTheme();

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar style={colors.statusBarStyle} />
      <ConnectionBanner />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)/login" />
        <Stack.Screen name="(tabs)" />
      </Stack>
      <NotificationOutlet />
    </View>
  );
}

export default function RootLayout() {
  useEffect(() => {
    async function initApp() {
      try {
        if (Platform.OS !== 'web') {
          // Initialize SQLite local database and migrations asynchronously
          await getDatabase();
          // Non-blocking startup retention cleanup (preserves offline drafts and active orders)
          void runAutomaticMobilePhotoCleanup().catch(() => {});
        }
      } catch (err) {
        console.error('Failed to initialize mobile app foundation:', err);
      }
    }

    initApp();
  }, []);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <NotificationProvider>
            <AuthProvider>
              <BranchProvider>
                <ProtectedRoutes>
                  <ThemedAppContainer />
                </ProtectedRoutes>
              </BranchProvider>
            </AuthProvider>
          </NotificationProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
    zIndex: 999,
  },
});
