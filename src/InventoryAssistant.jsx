import { useEffect, useRef, useState } from 'react';
import { BarChart3, Bot, Mic, PackageCheck, Send, Sparkles, Square, Trash2, TrendingUp, Trophy, UserRound, Volume2, Wallet } from 'lucide-react';
import { useAssistantVoice } from './useAssistantVoice.js';
import { useAssistantSpeech } from './useAssistantSpeech.js';
import './inventory-assistant.css';

const prompts = [
  { label: 'Yesterday’s sales', question: 'What were yesterday’s sales?', icon: BarChart3 },
  { label: 'Pending packing', question: 'Which orders are waiting to be packed?', icon: PackageCheck },
  { label: 'Top products', question: 'Which products sold the most in the last 30 days?', icon: TrendingUp },
  { label: 'Top salesperson', question: 'Which salesperson had the highest sales this week?', icon: Trophy },
];

export function InventoryAssistant({ api, user }) {
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [previous, setPrevious] = useState(null);
  const [previousBusiness, setPreviousBusiness] = useState(null);
  const [previousPayment, setPreviousPayment] = useState(null);
  const [previousTransactions, setPreviousTransactions] = useState(null);
  const [previousStock, setPreviousStock] = useState(null);
  const [previousPartyBalance, setPreviousPartyBalance] = useState(null);
  const [previousPartyPayment, setPreviousPartyPayment] = useState(null);
  const [previousNewTeam, setPreviousNewTeam] = useState(null);
  const voice = useAssistantVoice(setQuestion);
  const speech = useAssistantSpeech();
  const messagesPane = useRef(null);
  const input = useRef(null);
  const suggestions = user.role === 'Packer' ? [prompts[1]] : user.role === 'Sales Person' ? prompts.slice(0, 3)
    : [{ label: 'Party balances', question: 'Which parties owe us and whom do we owe?', icon: Wallet }, ...prompts];
  useEffect(() => {
    if (messagesPane.current) messagesPane.current.scrollTop = messagesPane.current.scrollHeight;
  }, [messages, busy]);
  useEffect(() => {
    if (input.current) {
      input.current.style.height = 'auto';
      input.current.style.height = Math.min(input.current.scrollHeight, 90) + 'px';
    }
  }, [question]);

  async function ask(value) {
    const text = value.trim();
    if (!text || busy) return;
    voice.cancelVoice();
    speech.stop();
    setQuestion('');
    setMessages(old => [...old, { role: 'user', text }].slice(-39));
    setBusy(true);
    try {
      const history = messages.filter(message => ['user', 'assistant'].includes(message.role)).slice(-6)
        .map(message => ({ role: message.role, text: message.text || message.answer || '' }));
      const result = await api('/inventory-assistant', { method: 'POST', body: JSON.stringify({ question: text, previous, previousBusiness, previousPayment, previousTransactions, previousStock, previousPartyBalance, previousPartyPayment, previousNewTeam, history }) });
      setPrevious(result.plan && !['identity', 'unsupported'].includes(result.plan.intent) ? result.plan : null);
      setPreviousBusiness(result.businessPlan || null);
      setPreviousPayment(result.paymentPlan || null);
      setPreviousTransactions(result.transactionPlan || null);
      setPreviousStock(result.stockPlan || null);
      setPreviousPartyBalance(result.partyBalancePlan || null);
      setPreviousPartyPayment(result.partyPaymentPlan || null);
      setPreviousNewTeam(result.newTeamPlan || null);
      setMessages(old => [...old, { role: 'assistant', ...result }]);
      if (speech.auto) speech.speak(result, messages.length + 1);
    } catch (error) {
      setMessages(old => [...old, { role: 'error', text: error.message || 'The assistant could not respond. Please try again.' }]);
    } finally {
      setBusy(false);
      if (!window.matchMedia('(pointer: coarse)').matches) input.current?.focus();
    }
  }

  return <section className="inventory-assistant-page">
    <div className="assistant-panel">
      <header className="assistant-panel-header">
        <div className="assistant-title"><span className="assistant-title-icon"><Sparkles size={20} /></span><div><h1>Inventory assistant</h1><p>Sales, stock, purchases and payments</p></div></div>
        <button type="button" className="button button-quiet assistant-clear" disabled={busy || !messages.length} aria-label="Clear chat" title="Clear chat" onClick={() => { voice.cancelVoice(); speech.stop(); setMessages([]); setPrevious(null); setPreviousBusiness(null); setPreviousPayment(null); setPreviousTransactions(null); setPreviousStock(null); setPreviousPartyBalance(null); setPreviousPartyPayment(null); setPreviousNewTeam(null); }}><Trash2 size={15} /><span>Clear chat</span></button>
      </header>
      <div className={'assistant-messages' + (!messages.length ? ' is-empty' : '')} ref={messagesPane} aria-live="polite">
        {!messages.length && <div className="assistant-welcome"><span className="assistant-welcome-icon"><Bot size={23} /></span><strong>How can I help?</strong><span>Choose a question or type your own.</span><div className="assistant-suggestions">{suggestions.map(({ label, question: prompt, icon: Icon }) => <button key={label} type="button" onClick={() => ask(prompt)}><Icon size={17} /><span>{label}</span></button>)}</div></div>}
        {messages.map((message, index) => <div className={`assistant-message ${message.role}`} key={index}>
          <div className="assistant-message-icon">{message.role === 'user' ? <UserRound size={16} /> : <Bot size={16} />}</div>
          <div className="assistant-bubble"><strong>{message.role === 'user' ? 'You' : 'Assistant'}</strong>{message.source && <small className="assistant-source"> · {message.source === 'records' ? 'Inventory records' : message.source === 'local' ? 'Local fallback' : 'Saraswati AI'}</small>}<p>{message.text || message.answer}</p>
            {message.reports?.map((report, index) => <div key={index}><p>{report.answer}</p><div className="assistant-results">{report.rows?.map((row, i) => <div key={i}><span><b>{row.label}</b><small>{row.detail}</small></span><strong>{row.value}</strong></div>)}</div>{report.note && <small>{report.note}</small>}</div>)}
            {!!message.rows?.length && <div className="assistant-results">{message.rows.map((row, i) => <div key={i}><span><b>{row.label}</b><small>{row.detail}</small></span><strong>{row.value}</strong></div>)}</div>}
            {message.note && <small>{message.note}</small>}
            {message.role === 'assistant' && speech.supported && <button type="button" className="assistant-speak" onClick={() => speech.speaking === index ? speech.stop() : speech.speak(message, index)}
              aria-label={speech.speaking === index ? 'Stop reading reply' : 'Read reply aloud'}>
              {speech.speaking === index ? <Square size={13} /> : <Volume2 size={15} />}{speech.speaking === index ? 'Stop' : 'Listen'}</button>}
          </div>
        </div>)}
        {busy && <div className="assistant-thinking">Checking your inventory records…</div>}
      </div>
      <form className="assistant-compose" onSubmit={event => { event.preventDefault(); ask(question); }}>
        <div className="assistant-compose-row"><textarea ref={input} rows={1} value={question} onChange={event => { if (voice.listening) voice.cancelVoice(); setQuestion(event.target.value); }} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(question); } }} maxLength={300} placeholder="Ask about inventory…" aria-label="Ask the inventory assistant" disabled={busy} />
          <button type="button" className={`button button-quiet assistant-mic ${voice.listening ? 'is-listening' : ''}`}
            disabled={busy || !voice.available} aria-pressed={voice.listening}
            aria-label={voice.listening ? 'Stop voice input' : 'Start voice input'}
            title={voice.listening ? 'Stop listening' : 'Speak your question'} onClick={() => voice.toggleVoice(question)}>
            {voice.listening ? <Square size={16} /> : <Mic size={18} />}
          </button>
          <button type="submit" className="button button-primary assistant-send" disabled={busy || !question.trim()} aria-label="Send question"><Send size={17} /><span>Send</span></button></div>
        <div className="assistant-compose-meta">
        <div className="assistant-voice-options">
          <label>Voice language <select value={voice.language} disabled={busy || voice.listening || !voice.available} onChange={event => voice.setLanguage(event.target.value)}>
            <option value="en-IN">English (India)</option><option value="hi-IN">Hindi</option>
          </select></label>
          <span className={voice.listening || voice.voiceError || !voice.available ? 'assistant-voice-status' : 'assistant-voice-hint'} role="status">{voice.listening ? 'Listening… Review before sending.' : voice.voiceError || (!voice.available ? (voice.secure ? 'Voice input is unavailable in this browser.' : 'Voice input requires HTTPS or localhost.') : 'Tap the microphone to speak.')}</span>
          {speech.supported && <label className="assistant-auto-speech"><input type="checkbox" checked={speech.auto} onChange={e => speech.toggleAuto(e.target.checked)} /> Read replies aloud</label>}
        </div>
        <details className="assistant-privacy"><summary>Privacy</summary><p>Voice recognition and read-aloud may use your browser’s speech services. Saraswati AI can send questions, recent chat and authorized report results to its external AI service. Access follows your role.</p></details>
        </div>
      </form>
    </div>
  </section>;
}
