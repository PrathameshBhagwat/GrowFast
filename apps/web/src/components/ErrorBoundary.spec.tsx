import '@testing-library/jest-dom';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

const FaultyComponent: React.FC<{ shouldThrow?: boolean }> = ({ shouldThrow = true }) => {
  if (shouldThrow) {
    throw new Error('Test unhandled crash in component tree');
  }
  return <div>Healthy Component Content</div>;
};

describe('ErrorBoundary', () => {
  let consoleErrorMock: any;

  beforeEach(() => {
    consoleErrorMock = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorMock.mockRestore();
  });

  it('renders children normally when no error occurs', () => {
    render(
      <ErrorBoundary>
        <div>Normal Application View</div>
      </ErrorBoundary>,
    );

    expect(screen.getByText('Normal Application View')).toBeInTheDocument();
  });

  it('catches render error and displays user-friendly recovery UI', () => {
    render(
      <ErrorBoundary>
        <FaultyComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reload Page/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Return to Home/i })).toBeInTheDocument();
    expect(screen.queryByText('Test unhandled crash in component tree')).not.toBeInTheDocument();
  });

  it('renders custom fallback when provided', () => {
    render(
      <ErrorBoundary fallback={<div>Custom Error Fallback</div>}>
        <FaultyComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Custom Error Fallback')).toBeInTheDocument();
  });

  it('triggers reload when Reload Page button is clicked', () => {
    const originalReload = window.location.reload;
    const reloadMock = vi.fn();
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...window.location, reload: reloadMock },
    });

    render(
      <ErrorBoundary>
        <FaultyComponent />
      </ErrorBoundary>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Reload Page/i }));
    expect(reloadMock).toHaveBeenCalledTimes(1);

    window.location.reload = originalReload;
  });
});
