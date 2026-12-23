import test from 'node:test';
import assert from 'node:assert/strict';
import { speechTranscript } from './useAssistantVoice.js';

test('combines speech results without duplicating interim transcripts', () => {
  assert.equal(speechTranscript([[{ transcript: ' air filter ' }], [{ transcript: ' sales today ' }]]), 'air filter sales today');
  assert.equal(speechTranscript([]), '');
});
