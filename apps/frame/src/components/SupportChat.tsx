import React, { useEffect, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  MessageCircle,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { AppChatContext, ChatMessage } from '../types/photo';

const CHAT_STORAGE_KEY = 'frame_support_chat_v1';

interface SupportChatProps {
  open: boolean;
  onClose: () => void;
  appContext: AppChatContext;
  getCurrentImageSnapshot?: () => Promise<string | null> | string | null;
  onNotice: (message: string) => void;
}

function loadChatHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m) =>
          m &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string'
      )
      .slice(-40);
  } catch {
    return [];
  }
}

function saveChatHistory(messages: ChatMessage[]) {
  try {
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-40)));
  } catch {
    // Ignore storage limits
  }
}

function buildQuickPrompts(ctx: AppChatContext): string[] {
  if (ctx.view === 'develop') {
    return [
      'Which film look fits this photo best?',
      'How do I recover bright highlights?',
      'Are my original edits safe?',
    ];
  }
  if (ctx.view === 'library') {
    return [
      'How does Best Shot Finder work?',
      'Where are my photos stored?',
      'How do I compare original vs edited?',
    ];
  }
  return [
    'How can I improve the lighting here?',
    'What camera angle works best?',
    'How do manual controls work?',
  ];
}

function formatContextSummary(ctx: AppChatContext): string {
  if (ctx.view === 'develop') {
    const parts = ['Develop'];
    if (ctx.activePhotoLabel) parts.push(ctx.activePhotoLabel);
    if (ctx.activePhotoLook) parts.push(ctx.activePhotoLook);
    return parts.join(' · ');
  }
  if (ctx.view === 'library') {
    return `Library · ${ctx.libraryCount} ${ctx.libraryCount === 1 ? 'photo' : 'photos'}`;
  }
  const parts = [ctx.cameraActive ? 'Live Camera' : ctx.activeSceneLabel || 'Camera'];
  if (ctx.aspectRatio) parts.push(ctx.aspectRatio);
  if (ctx.activePoseName) parts.push(`Pose: ${ctx.activePoseName}`);
  return parts.join(' · ');
}

export const SupportChat: React.FC<SupportChatProps> = ({
  open,
  onClose,
  appContext,
  getCurrentImageSnapshot,
  onNotice,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const loaded = loadChatHistory();
    if (loaded.length > 0) return loaded;
    return [
      {
        id: 'welcome-frame',
        role: 'assistant',
        text: 'Hi, I’m Frame Support. I remember our chat and can see what you’re working on—ask about camera angles, lighting, film looks, or how any tool in Frame works.',
        createdAt: Date.now(),
      },
    ];
  });

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [includePhoto, setIncludePhoto] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    saveChatHistory(messages);
  }, [messages]);

  useEffect(() => {
    if (open) {
      const t = window.setTimeout(() => {
        listRef.current?.scrollTo({
          top: listRef.current.scrollHeight,
          behavior: 'smooth',
        });
        inputRef.current?.focus();
      }, 80);
      return () => window.clearTimeout(t);
    }
  }, [open, messages.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const sendMessage = async (textToSend?: string) => {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || sending) return;

    setErrorMsg(null);
    setSending(true);
    setInput('');

    let attachedImage: string | null = null;
    if (includePhoto && getCurrentImageSnapshot) {
      try {
        attachedImage = await getCurrentImageSnapshot();
      } catch {
        attachedImage = null;
      }
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAt: Date.now(),
      hasImage: Boolean(attachedImage),
      contextLabel: formatContextSummary(appContext),
    };

    const historyForApi = messages
      .filter((m) => m.id !== 'welcome-frame')
      .slice(-16)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: historyForApi,
          appContext,
          imageBase64: attachedImage || undefined,
          mimeType: 'image/jpeg',
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Could not reach Frame Support.');
      }

      const replyMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: String(data.reply || ''),
        createdAt: Date.now(),
      };

      setMessages((prev) => [...prev, replyMsg]);
      if (attachedImage) setIncludePhoto(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to send message right now.';
      setErrorMsg(msg);
      onNotice(msg);
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => {
    const fresh: ChatMessage[] = [
      {
        id: 'welcome-frame',
        role: 'assistant',
        text: 'Conversation cleared. How can I help with your next shot or edit in Frame?',
        createdAt: Date.now(),
      },
    ];
    setMessages(fresh);
    setErrorMsg(null);
    saveChatHistory(fresh);
    onNotice('Started a fresh chat');
  };

  if (!open) return null;

  const quickPrompts = buildQuickPrompts(appContext);
  const canAttachPhoto = Boolean(getCurrentImageSnapshot) && appContext.view !== 'library';

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-end bg-black/45 backdrop-blur-[2px] sm:p-4 lg:p-6"
      onClick={onClose}
    >
      <section
        className="animate-panel-rise glass-surface-strong flex h-[82dvh] w-full flex-col overflow-hidden rounded-t-3xl sm:h-[600px] sm:max-h-[88dvh] sm:max-w-[400px] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Frame Support chat"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-300/15 text-amber-300">
              <MessageCircle className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Frame Support</h2>
              <p className="truncate text-[11px] text-zinc-400">
                {formatContextSummary(appContext)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear conversation history"
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close support chat"
              className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Message List */}
        <div
          ref={listRef}
          className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
        >
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'bg-amber-300 text-zinc-950 font-medium'
                      : 'bg-white/8 text-zinc-100 ring-1 ring-white/10'
                  }`}
                >
                  {msg.hasImage && (
                    <div className="mb-1 flex items-center gap-1 text-[11px] opacity-75">
                      <ImageIcon className="h-3 w-3" />
                      <span>Current view attached</span>
                    </div>
                  )}
                  {msg.text}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start">
              <div className="rounded-2xl bg-white/8 px-3.5 py-2.5 text-xs text-zinc-300 ring-1 ring-white/10">
                Thinking…
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-2xl bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200 ring-1 ring-rose-400/25">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Quick Context Suggestions */}
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-4 pb-2">
          {quickPrompts.map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => sendMessage(q)}
              className="glass-button shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:text-white disabled:opacity-45"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="pb-safe border-t border-white/10 px-3 pt-2.5 pb-3"
        >
          <div className="flex items-center gap-2">
            {canAttachPhoto && (
              <button
                type="button"
                onClick={() => setIncludePhoto((p) => !p)}
                aria-label={includePhoto ? 'Detach current view' : 'Attach current view'}
                aria-pressed={includePhoto}
                title="Share current photo with Frame Support"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
                  includePhoto
                    ? 'bg-amber-300/20 text-amber-300 ring-1 ring-amber-300/60'
                    : 'bg-white/8 text-zinc-300 hover:bg-white/15'
                }`}
              >
                <ImageIcon className="h-4 w-4" />
              </button>
            )}
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                includePhoto
                  ? 'Ask about this photo’s light or angle…'
                  : 'Ask Frame Support anything…'
              }
              className="h-11 min-w-0 flex-1 rounded-full bg-white/8 px-4 text-base text-white placeholder-zinc-400 ring-1 ring-white/12 focus:outline-none focus:ring-amber-300/70 sm:text-sm"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              aria-label="Send message"
              className="glass-accent-button flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1.5 px-2 text-[10px] text-zinc-500">
            Remembers this conversation locally in your browser · No account required
          </p>
        </form>
      </section>
    </div>
  );
};
