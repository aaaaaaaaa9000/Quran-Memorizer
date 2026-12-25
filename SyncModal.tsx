import React, { useEffect, useState } from 'react';
import { prepareSignIn, type Account } from './account';
import { formatCode, type LinkResult, type SignInResult, type SyncStatus } from './progressSync';

const LINK_MESSAGES: Record<LinkResult, string> = {
  ok: 'تم الربط وإضافة التقدم المحفوظ بهذا الكود.',
  invalid: 'الكود غير مكتمل. اكتب الـ 12 حرفاً ورقماً كما تظهر على الجهاز الآخر.',
  'not-found': 'لا يوجد تقدم محفوظ بهذا الكود. راجع الحروف وحاول مرة أخرى.',
  error: 'تعذّر الاتصال. تأكد من الإنترنت وحاول مرة أخرى.',
};

const SIGN_IN_MESSAGES: Record<SignInResult, string> = {
  ok: '',
  cancelled: 'لم يكتمل الدخول. يمكنك المحاولة مرة أخرى.',
  blocked: 'المتصفح منع نافذة الدخول. اسمح بالنوافذ المنبثقة لهذا الموقع وحاول مرة أخرى.',
  unavailable: 'الدخول بحساب جوجل غير متاح من هنا الآن. التقدم ما زال محفوظاً كما هو.',
  error: 'تعذّر الدخول. تأكد من الإنترنت وحاول مرة أخرى.',
};

const STATUS_TEXT: Record<SyncStatus, string> = {
  idle: 'سيبدأ الحفظ أونلاين مع أول آية تحددها كمحفوظة.',
  saving: 'جارٍ الحفظ...',
  saved: 'التقدم محفوظ أونلاين.',
  error: 'لا يوجد اتصال الآن. التقدم محفوظ على هذا الجهاز وسيُرفع تلقائياً.',
  'signed-out': 'انتهى الدخول بحسابك على هذا الجهاز. ادخل مرة أخرى ليستمر الحفظ أونلاين.',
};

interface SyncModalProps {
  code: string | null;
  account: Account | null;
  status: SyncStatus;
  onLink: (code: string) => Promise<LinkResult>;
  onSignIn: () => Promise<SignInResult>;
  onSignOut: () => Promise<boolean>;
  onClose: () => void;
  isEyeComfortMode: boolean;
}

export const SyncModal: React.FC<SyncModalProps> = ({
  code, account, status, onLink, onSignIn, onSignOut, onClose, isEyeComfortMode,
}) => {
  const [input, setInput] = useState('');
  const [isLinking, setIsLinking] = useState(false);
  const [result, setResult] = useState<LinkResult | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const [isAccountBusy, setIsAccountBusy] = useState(false);
  const [signInResult, setSignInResult] = useState<SignInResult | null>(null);
  const [signOutStep, setSignOutStep] = useState<'confirm' | 'failed' | null>(null);
  const isSignedIn = account !== null && status !== 'signed-out';

  useEffect(prepareSignIn, []);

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

  const handleSignIn = async () => {
    setIsAccountBusy(true);
    setSignInResult(null);
    setSignInResult(await onSignIn());
    setSignOutStep(null);
    setIsAccountBusy(false);
  };

  const handleSignOut = async () => {
    setIsAccountBusy(true);
    setSignOutStep((await onSignOut()) ? null : 'failed');
    setSignInResult(null);
    setIsAccountBusy(false);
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

        {isSignedIn ? (
          <div className={`border rounded-xl p-4 mb-6 ${field}`}>
            <p className="text-slate-400 text-sm">التقدم محفوظ في حساب جوجل:</p>
            <p dir="ltr" className="text-white font-semibold text-right break-all mt-1">{account.email}</p>
            <p className="text-slate-400 text-sm mt-2">ادخل بنفس الحساب على أي جهاز آخر وستجد نفس التقدم.</p>
            {signOutStep === null ? (
              <button onClick={() => setSignOutStep('confirm')} className="mt-3 text-sm text-slate-400 underline hover:text-slate-200">
                تسجيل الخروج
              </button>
            ) : (
              <div className="mt-3">
                <p role="alert" className={`text-sm ${signOutStep === 'failed' ? 'text-rose-400' : 'text-slate-300'}`}>
                  {signOutStep === 'failed'
                    ? 'لم يتم الخروج لأن آخر التقدم لم يُحفظ في حسابك بعد. تأكد من الإنترنت وحاول مرة أخرى.'
                    : 'سيُزال التقدم من هذا الجهاز ويبقى محفوظاً في حسابك.'}
                </p>
                <div className="flex gap-2 mt-3">
                  <button onClick={handleSignOut} disabled={isAccountBusy} className={`flex-1 py-2 rounded-xl font-semibold disabled:opacity-50 ${secondary}`}>
                    {isAccountBusy ? 'لحظة...' : 'تسجيل الخروج'}
                  </button>
                  <button onClick={() => setSignOutStep(null)} disabled={isAccountBusy} className="flex-1 py-2 text-slate-400 hover:text-slate-200">
                    إلغاء
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="mb-6">
            <button
              onClick={handleSignIn}
              disabled={isAccountBusy}
              className="w-full py-3 rounded-xl font-bold bg-white text-slate-800 hover:bg-slate-100 transition-colors flex items-center justify-center gap-3 disabled:opacity-60"
            >
              <svg className="h-5 w-5" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              {isAccountBusy ? 'جارٍ الدخول...' : 'الدخول بحساب جوجل'}
            </button>
            <p className="text-slate-400 text-sm mt-2">
              اختياري. تقدمك الحالي ينتقل إلى حسابك، وتجده على أي جهاز تدخل منه بنفس الحساب.
            </p>
            {signInResult && signInResult !== 'ok' && (
              <p role="alert" className="mt-2 text-sm text-rose-400">{SIGN_IN_MESSAGES[signInResult]}</p>
            )}
          </div>
        )}

        {code && (
          <div className="mb-6">
            <p className="text-slate-400 text-sm mb-2">أو بدون حساب، احتفظ بهذا الكود لترجع لتقدمك من أي جهاز:</p>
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
            {isSignedIn ? 'لديك كود قديم؟ اكتبه هنا لإضافة تقدمه إلى حسابك:' : 'لديك تقدم على جهاز آخر؟ اكتب الكود الخاص به هنا:'}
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
            {isLinking ? 'جارٍ الربط...' : isSignedIn ? 'إضافة التقدم' : 'ربط بالجهاز الآخر'}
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
