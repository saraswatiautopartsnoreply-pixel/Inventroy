import { useEffect, useRef, useState } from 'react';

export function speechTranscript(results) {
  return Array.from(results || [], result => result?.[0]?.transcript?.trim() || '').filter(Boolean).join(' ');
}

export function useAssistantVoice(setQuestion) {
  const recognitionRef = useRef(null);
  const [listening, setListening] = useState(false);
  const [language, setLanguage] = useState('en-IN');
  const [voiceError, setVoiceError] = useState('');
  const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const secure = typeof window !== 'undefined' && window.isSecureContext;
  const available = Boolean(Recognition && secure);

  function cancelVoice() {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) recognition.abort();
    setListening(false);
  }

  useEffect(() => () => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) recognition.abort();
  }, []);

  function toggleVoice(currentQuestion) {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    if (!available) {
      setVoiceError(!secure ? 'Voice input requires HTTPS or localhost.' : 'Voice input is unavailable in this browser. Try Chrome or Edge.');
      return;
    }
    setVoiceError('');
    const recognition = new Recognition();
    recognition.lang = language;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    const prefix = currentQuestion.trim();
    recognition.onresult = event => {
      if (recognitionRef.current !== recognition) return;
      const transcript = speechTranscript(event.results);
      setQuestion([prefix, transcript].filter(Boolean).join(' ').slice(0, 300));
    };
    recognition.onerror = event => {
      if (recognitionRef.current !== recognition) return;
      const messages = {
        'not-allowed': 'Microphone permission was denied. Allow it in your browser settings.',
        'service-not-allowed': 'Your browser blocked the speech service.',
        'audio-capture': 'No microphone was detected.',
        'no-speech': 'No speech detected. Please try again.',
        network: 'Speech recognition could not connect. Check your connection.',
      };
      setVoiceError(messages[event.error] || 'Voice input stopped. Please try again.');
      recognitionRef.current = null;
      setListening(false);
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListening(false);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setVoiceError('Could not start the microphone. Please try again.');
    }
  }
  return { available, secure, listening, language, setLanguage, voiceError, toggleVoice, cancelVoice };
}
