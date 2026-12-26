import test from 'node:test';
import assert from 'node:assert/strict';
import { speechLocale, speechText } from './useAssistantSpeech.js';

test('speech includes report rows and limits long results', () => {
  const text = speechText({ answer: 'Party balances', rows: Array.from({ length: 10 }, (_, i) => ({ label: 'Party ' + i, value: '₹100', detail: 'Party owes us' })) });
  assert.match(text, /Party 0,  rupees 100, Party owes us/);
  assert.doesNotMatch(text, /Party 8/);
  assert.match(text, /More results/);
});

test('speech selects Hindi for Hindi and Hinglish replies', () => {
  assert.equal(speechLocale('हमें लेना है'), 'hi-IN');
  assert.equal(speechLocale('Humein 100 lena hai'), 'hi-IN');
  assert.equal(speechLocale('Party owes us 100'), 'en-IN');
});
