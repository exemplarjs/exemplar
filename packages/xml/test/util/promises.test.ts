import { describe, expect, it } from 'vitest';
import { ignoreRejection } from '@/util/promises';

describe('abandon', () => {
  it('handles the rejection of a promise no one awaits, and leaves the promise as it is', async () => {
    const failure = new Error('late');
    const promise = Promise.reject(failure);
    ignoreRejection(promise);
    ignoreRejection(Promise.resolve(1));
    await expect(promise).rejects.toBe(failure);
  });
});
