import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

const mockApiRequest = jest.fn();
jest.mock('@/lib/query-client', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
  getQueryFn: () => async () => null,
}));
jest.mock('expo-notifications', () => ({}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'device' }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null), setItem: jest.fn(async () => {}), removeItem: jest.fn(async () => {}),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/components/KeyboardAwareScrollViewCompat', () => ({
  KeyboardAwareScrollViewCompat: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, serverMessage } from '../client/contexts/AuthContext';
import LoginScreen from '../app/(auth)/login';

it('has no Register link and shows a wrong password in plain words', async () => {
  mockApiRequest.mockRejectedValue(new Error('401: {"message":"That email and password don\'t match."}'));
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } } });
  const screen = render(
    <QueryClientProvider client={client}><AuthProvider><LoginScreen /></AuthProvider></QueryClientProvider>,
  );
  expect(screen.queryByText(/register/i)).toBeNull();
  fireEvent.changeText(screen.getByTestId('login-username'), 'a@b.co');
  fireEvent.changeText(screen.getByTestId('login-password'), 'example-only');
  fireEvent.press(screen.getByTestId('login-submit'));
  await waitFor(() => expect(screen.getByText("That email and password don't match.")).toBeTruthy());
});

it('never shows a raw server reply', () => {
  expect(serverMessage(new Error('502: <!DOCTYPE html>'), 'Try again.')).toBe('Try again.');
  expect(serverMessage(new Error('400: {}'), 'Try again.')).toBe('Try again.');
  expect(serverMessage(new Error('Choose your own password'), 'Try again.')).toBe('Choose your own password');
});
