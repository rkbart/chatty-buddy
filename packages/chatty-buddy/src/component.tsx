import React, { useState, useEffect, useRef, useCallback, useId } from 'react';
import Markdown from 'react-markdown';
import type { RagChatbotProps, Message } from './types.ts';
import { createSSEParser, interpretChatEvent, type SSEEvent } from './sse.ts';
import './styles.css';

export function RagChatbot({
  apiUrl = 'http://localhost:3000',
  position = 'bottom-right',
  theme = 'light',
  title = 'AI Assistant',
  primaryColor = '#007bff',
  placeholder = 'Ask me anything...',
  showAbout = true,
  buyMeACoffeeUrl = 'https://buymeacoffee.com/rkbart',
  githubUrl = 'https://github.com/rkbart/chatty-buddy',
  about,
  className,
  style,
  onMessage,
  headers,
  autoIngest = false,
  onError,
}: RagChatbotProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isIngesting, setIsIngesting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [showAboutPanel, setShowAboutPanel] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Refs so inline `headers={{...}}` / callbacks don't re-trigger the mount effect every render.
  const headersRef = useRef(headers);
  headersRef.current = headers;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const reportError = (error: unknown) =>
    onErrorRef.current?.(error instanceof Error ? error : new Error(String(error)));
  const windowId = `rag-chatbot-window-${useId()}`;
  const titleId = `${windowId}-title`;

  // Check server connection on mount
  useEffect(() => {
    const checkServer = async () => {
      try {
        const response = await fetch(`${apiUrl}/health`, { headers: headersRef.current });
        if (response.ok) {
          setIsConnected(true);
          setServerError(null);

          // Opt-in only: the server already ingests on startup, and a write on every mount is unsafe.
          if (autoIngest) {
            setIsIngesting(true);
            try {
              const ingestResponse = await fetch(`${apiUrl}/api/documents/ingest`, {
                method: 'POST',
                headers: headersRef.current,
              });
              if (!ingestResponse.ok) throw new Error(`Ingest failed: ${ingestResponse.status}`);
            } catch (error) {
              console.error('Document ingestion error:', error);
              reportError(error);
            } finally {
              setIsIngesting(false);
            }
          }
        } else {
          throw new Error(`Health check failed: ${response.status}`);
        }
      } catch (error) {
        setServerError('Server not running. Start the server with: npx chatty-buddy-server');
        reportError(error);
      }
    };

    checkServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiUrl, autoIngest]);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Focus input when chat opens
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
    }
  }, [isOpen]);

  const handleSend = useCallback(async () => {
    if (!input.trim() || isLoading || !isConnected) return;

    const userMessage: Message = { role: 'user', content: input };
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    try {
      const response = await fetch(`${apiUrl}/api/chat`, {
        method: 'POST',
        headers: { ...headersRef.current, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [...messages, userMessage],
        }),
      });

      if (!response.ok) {
        throw new Error('Chat request failed');
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('No response body');

      const decoder = new TextDecoder();
      const parser = createSSEParser();
      let assistantMessage = '';

      setMessages((prev) => [...prev, { role: 'assistant', content: '' }]);

      // Applies events in order; returns true once the stream signals completion.
      const apply = (events: SSEEvent[]): boolean => {
        for (const ev of events) {
          const update = interpretChatEvent(ev);
          if (update.replace !== undefined) assistantMessage = update.replace;
          else if (update.append) assistantMessage += update.append;
          if (update.replace !== undefined || update.append) {
            const content = assistantMessage;
            setMessages((prev) => [...prev.slice(0, -1), { role: 'assistant', content }]);
          }
          if (update.done) return true;
        }
        return false;
      };

      let finished = false;
      while (!finished) {
        const { done, value } = await reader.read();
        if (done) {
          apply([...parser.push(decoder.decode()), ...parser.flush()]);
          break;
        }
        finished = apply(parser.push(decoder.decode(value, { stream: true })));
      }
      if (finished) reader.cancel().catch(() => {});

      // Call onMessage callback
      if (onMessage) {
        onMessage({ role: 'assistant', content: assistantMessage });
      }
    } catch (error) {
      console.error('Chat error:', error);
      reportError(error);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: 'Sorry, an error occurred. Please try again.' },
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [input, isLoading, isConnected, messages, apiUrl, onMessage]);

  const close = () => {
    setShowAboutPanel(false);
    setIsOpen(false);
  };

  return (
    <div
      className={`rag-chatbot rag-chatbot--${position} rag-chatbot--${theme}${className ? ` ${className}` : ''}`}
      style={{ '--primary-color': primaryColor, ...style } as React.CSSProperties}
    >
      {/* Chat widget button */}
      <button
        ref={toggleRef}
        className="rag-chatbot__toggle"
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        aria-label={isOpen ? 'Close chat' : 'Open chat'}
        aria-expanded={isOpen}
        aria-controls={windowId}
      >
        {isOpen ? '×' : '💬'}
      </button>

      {/* Chat window */}
      {isOpen && (
        <div
          id={windowId}
          className="rag-chatbot__window"
          role="dialog"
          aria-labelledby={titleId}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            close();
            toggleRef.current?.focus();
          }}
        >
          <div className="rag-chatbot__header">
            <h3 id={titleId}>{title}</h3>
            <div className="rag-chatbot__header-actions">
              {isIngesting && <span className="rag-chatbot__ingesting">📚 Indexing...</span>}
              {showAbout && (
                <button
                  className="rag-chatbot__header-about"
                  onClick={() => setShowAboutPanel(true)}
                  aria-label="About"
                >
                  ⓘ
                </button>
              )}
              <button onClick={close} aria-label="Close">
                ×
              </button>
            </div>
          </div>

          {serverError && (
            <div className="rag-chatbot__error">
              <p>⚠️ {serverError}</p>
            </div>
          )}

          <div className="rag-chatbot__messages" aria-live="polite">
            {messages.length === 0 && (
              <div className="rag-chatbot__welcome">
                <p>👋 Hi! Ask me anything about your documents.</p>
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i} className={`rag-chatbot__message rag-chatbot__message--${msg.role}`}>
                <div className="rag-chatbot__message-content">
                  {msg.role === 'assistant' ? (
                    <Markdown>{msg.content}</Markdown>
                  ) : (
                    msg.content
                  )}
                </div>
              </div>
            ))}

            {isLoading && messages[messages.length - 1]?.role !== 'assistant' && (
              <div className="rag-chatbot__message rag-chatbot__message--assistant rag-chatbot__message--loading">
                <div className="rag-chatbot__typing">
                  <span></span>
                  <span></span>
                  <span></span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="rag-chatbot__input">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && handleSend()}
              placeholder={placeholder}
              disabled={isLoading || !!serverError}
            />
            <button onClick={handleSend} disabled={isLoading || !input.trim() || !!serverError}>
              {isLoading ? '...' : '→'}
            </button>
          </div>

          {/* About panel */}
          {showAbout && showAboutPanel && (
            <div className="rag-chatbot__about" role="dialog" aria-label="About">
              <div className="rag-chatbot__about-header">
                <button
                  className="rag-chatbot__about-back"
                  onClick={() => setShowAboutPanel(false)}
                  aria-label="Back to chat"
                >
                  ←
                </button>
                <h3>About</h3>
              </div>
              <div className="rag-chatbot__about-body">
                <p className="rag-chatbot__about-text">
                  {about ??
                    'A completely free RAG chatbot that answers questions from your own documents.'}
                </p>
                {githubUrl && (
                  <p className="rag-chatbot__about-powered">
                    Powered by{' '}
                    <a href={githubUrl} target="_blank" rel="noopener noreferrer">
                      chatty-buddy
                    </a>
                  </p>
                )}
                {buyMeACoffeeUrl && (
                  <a
                    className="rag-chatbot__about-coffee"
                    href={buyMeACoffeeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span className="rag-chatbot__about-coffee-icon" aria-hidden="true">
                      ☕
                    </span>
                    <span className="rag-chatbot__about-coffee-text">
                      <strong>Buy me a coffee</strong>
                      <span>Support the developer of this assistant</span>
                    </span>
                    <span className="rag-chatbot__about-coffee-arrow" aria-hidden="true">
                      →
                    </span>
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
