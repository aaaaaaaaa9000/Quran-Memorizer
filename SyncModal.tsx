import React, { useEffect, useState } from 'react';
import { formatCode, type LinkResult, type SyncStatus } from './progressSync';

const LINK_MESSAGES: Record<LinkResult, string> = {
  ok: 'تم الربط. التقدم أصبح واحداً على الجهازين.',
  invalid: 'الكود غير مكتمل. اكتب الـ 12 حرفاً ورقماً كما تظهر على الجهاز الآخر.',
  'not-found': 'لا يوجد تقدم محفوظ بهذا الكود. راجع الحروف وحاول مرة أخرى.',
  error: 'تعذّر الاتصال. تأكد من الإنترنت وحاول مرة أخرى.',
};

const STATUS_TEXT: Record<SyncStatus, string> = {
  idle: 'سيبدأ الحفظ أونلاين مع أول آية تحددها كمحفوظة.',
  saving: 'جارٍ الحفظ...',
  saved: 'التقدم محفوظ أونلاين.',
  error: 'لا يوجد اتصال الآن. التقدم محفوظ على هذا الجهاز وسيُرفع تلقائياً.',
};

interface SyncModalProps {
  code: string | null;
  status: SyncStatus;
  onLink: (code: string) => Promise<LinkResult>;
  onClose: () => void;
  isEyeComfortMode: boolean;
}

export const SyncModal: React.FC<SyncModalProps> = ({ code, status, onLink, onClose, isEyeComfortMode }) => {
  const [input, setInput] = useState('');
  const [isLinking, setIsLinking] = useState(false);
  const [result, setResult] = useState<LinkResult | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleCopy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(formatCode(code));
      setIsCopied(true);
    } catch {
      // Clipboard blocked: the code is selectable on screen.
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsLinking(true);
    setResult(null);
    const linkResult = await onLink(input);
    setIsLinking(false);
    setResult(linkResult);
    if (linkResult === 'ok') setInput('');
  };

  const panel = isEyeComfortMode ? 'bg-[#181411] border-amber-900/40' : 'bg-slate-900 border-slate-800';
  const field = isEyeComfortMode ? 'bg-stone-900 border-amber-900/40' : 'bg-slate-950 border-slate-700';
  const accentText = isEyeComfortMode ? 'text-amber-300' : 'text-cyan-400';
  const primary = isEyeComfortMode
    ? 'bg-amber-400 text-stone-950 hover:bg-amber-300'
    : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400';
  const secondary = isEyeComfortMode
    ? 'bg-stone-800 text-stone-300 hover:bg-stone-700'
    : 'bg-slate-800 text-slate-300 hover:bg-slate-700';

  return (
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-title"
    >
      <div
        dir="rtl"
        className={`border rounded-2xl shadow-2xl w-full max-w-sm p-6 sm:p-8 max-h-full overflow-y-auto animate-scaleUp ${panel}`}
        onClick={e => e.stopPropagation()}
      >
        <h2 id="sync-title" className={`text-2xl font-bold mb-2 ${accentText}`}>حفظ التقدم أونلاين</h2>
        <p className="text-slate-300 mb-5" role="status">{STATUS_TEXT[status]}</p>

        {code && (
          <div className="mb-6">
            <p className="text-slate-400 text-sm mb-2">كود التقدم. احتفظ به لترجع لتقدمك من أي جهاز:</p>
            <div dir="ltr" className={`border rounded-xl py-3 text-center text-xl font-mono font-bold tracking-wider select-all text-white ${field}`}>
              {formatCode(code)}
            </div>
            <button onClick={handleCopy} className={`w-full mt-3 py-2.5 rounded-xl font-bold transition-colors ${primary}`}>
              {isCopied ? 'تم النسخ' : 'نسخ الكود'}
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <label htmlFor="sync-code" className="block text-slate-400 text-sm mb-2">
            لديك تقدم على جهاز آخر؟ اكتب الكود الخاص به هنا:
          </label>
          <input
            id="sync-code"
            dir="ltr"
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder="XXXX-XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className={`w-full border rounded-xl py-3 px-3 text-center text-lg font-mono text-white uppercase placeholder:text-slate-600 ${field}`}
          />
          <button
            type="submit"
            disabled={isLinking || input.trim() === ''}
            className={`w-full mt-3 py-2.5 rounded-xl font-semibold transition-colors disabled:opacity-50 ${secondary}`}
          >
            {isLinking ? 'جارٍ الربط...' : 'ربط بالجهاز الآخر'}
          </button>
          {result && (
            <p role="alert" className={`mt-3 text-sm ${result === 'ok' ? 'text-emerald-400' : 'text-rose-400'}`}>
              {LINK_MESSAGES[result]}
            </p>
          )}
        </form>

        <button onClick={onClose} className="w-full mt-4 py-2 text-slate-400 hover:text-slate-200">إغلاق</button>
      </div>
    </div>
  );
};
