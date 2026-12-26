import { useEffect, useRef, useState } from 'react';

export function speechText(message) {
  const lines = [message.text || message.answer];
  const append = report => {
    for (const row of (report.rows || []).slice(0, 8)) lines.push([row.label, row.value, row.detail].filter(Boolean).join(', '));
    if (report.rows?.length > 8) lines.push('More results are shown on screen.');
  };
  append(message);
  for (const report of message.reports || []) { lines.push(report.answer); append(report); }
  return lines.filter(Boolean).join('. ').slice(0, 2500).replaceAll('₹', ' rupees ');
}

export function speechLocale(text) {
  return /[\u0900-\u097f]|\b(?:humein|humko|lena|dena|ka|ki|kitna|kitni|hai|batao)\b/i.test(text) ? 'hi-IN' : 'en-IN';
}

export function useAssistantSpeech() {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  const [auto, setAuto] = useState(() => {
    try { return localStorage.getItem('saraswati-assistant-speech') === 'on'; } catch { return false; }
  });
  const [speaking, setSpeaking] = useState(null);
  const active = useRef(null);
  function stop() {
    active.current = null;
    if (supported) window.speechSynthesis.cancel();
    setSpeaking(null);
  }
  function speak(message, id) {
    if (!supported) return;
    stop();
    const text = speechText(message);
    if (!text) return;
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = speechLocale(text);
    const voices = window.speechSynthesis.getVoices();
    const matching = voices.filter(v => v.lang.toLowerCase().startsWith(utterance.lang.toLowerCase().slice(0, 2)));
    const voice = matching.find(v => v.localService && v.lang === utterance.lang) || matching.find(v => v.lang === utterance.lang) || matching[0];
    if (voice) utterance.voice = voice;
    utterance.rate = 0.95;
    active.current = utterance; setSpeaking(id);
    const finish = () => { if (active.current === utterance) { active.current = null; setSpeaking(null); } };
    utterance.onend = finish; utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  }
  function toggleAuto(value) {
    setAuto(value);
    try { localStorage.setItem('saraswati-assistant-speech', value ? 'on' : 'off'); } catch { /* storage may be disabled */ }
    if (!value) stop();
  }
  useEffect(() => () => { if (active.current && supported) window.speechSynthesis.cancel(); }, [supported]);
  return { supported, auto, toggleAuto, speaking, speak, stop };
}
