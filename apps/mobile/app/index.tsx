import React from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { Redirect, useRootNavigationState } from 'expo-router';
import { useAuth } from '../src/contexts/AuthContext';
import { GrowFastLogo } from '../src/components/GrowFastLogo';

export default function IndexScreen() {
  const { isAuthenticated, isLoading } = useAuth();
  const rootNavigationState = useRootNavigationState();

  if (isLoading || !rootNavigationState?.key) {
    return (
      <View style={styles.container}>
        <GrowFastLogo size={100} containerStyle={styles.logoContainer} tintOnDark={false} />
        <ActivityIndicator size="large" color="#2563eb" style={styles.spinner} />
      </View>
    );
  }

  if (isAuthenticated) {
    return <Redirect href="/(tabs)" />;
  }

  return <Redirect href="/(auth)/login" />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
  logoContainer: {
    marginBottom: 20,
  },
  spinner: {
    marginTop: 8,
  },
});
