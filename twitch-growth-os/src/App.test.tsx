import { render, screen } from '@testing-library/react';
import App from './App';
import { beforeEach, describe, expect, it } from 'vitest';

describe('App', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders the Twitch Growth OS heading', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Twitch Growth OS' })).toBeDefined();
  });

  it('exposes every surface from the design', () => {
    render(<App />);
    for (const name of ['Live', 'Signals', 'Clips', 'Community', 'Funnel', 'Ops']) {
      expect(screen.getByRole('tab', { name: new RegExp(name) })).toBeDefined();
    }
  });

  it('starts with an empty session instead of invented stream data', () => {
    render(<App />);
    expect(screen.getByText('Start a session')).toBeDefined();
    expect(screen.getByText('Previous sessions')).toBeDefined();
  });

  it('says capture is not running before it is started', () => {
    render(<App />);
    expect(screen.getByText('Not capturing')).toBeDefined();
  });
});
