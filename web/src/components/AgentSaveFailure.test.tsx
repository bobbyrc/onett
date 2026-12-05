// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { AgentSaveFailure } from './AgentSaveFailure';

describe('AgentSaveFailure', () => {
  it('warns that attempted settings may remain when rollback fails', () => {
    const error = new ApiError(500, 'the config was saved, but the daemon could not reload it: listen failed (also failed to restore config: disk full)');
    render(<AgentSaveFailure error={error} />);

    expect(screen.getByText(/could not restore the previous settings/i)).toBeTruthy();
    expect(screen.getByText(/may remain on disk and take effect after restart/i)).toBeTruthy();
    expect(screen.queryByText(/Onett restored the previous settings/i)).toBeNull();
  });
});
