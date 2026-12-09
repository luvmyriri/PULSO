import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Send, Loader2, Info } from 'lucide-react';
import { isNativeAndroid } from '../../utils/appContext';

export default function WizardCardFooter({
  onBack,
  canBack = true,
  backLabel,
  onContinue,
  isContinueDisabled = false,
  continueLabel,
  isSubmit = false,
  isSubmitting = false,
  noteText,
}) {
  const { t } = useTranslation();

  const resolvedBackText = backLabel || t('reportWizard.shell.back', 'Back');
  const resolvedContinueText =
    continueLabel ||
    (isSubmit
      ? t('reportWizard.shell.submitReport', 'Submit Report')
      : t('reportWizard.shell.continue', 'Continue'));
  const resolvedNote =
    noteText ||
    (isSubmit
      ? t('reportWizard.shell.reviewBeforeSubmit', 'Review your details carefully before submitting.')
      : t('reportWizard.shell.notSubmittedYet', 'Your report has not been submitted yet.'));
  const showNote = !isNativeAndroid() || isSubmit;

  return (
    <footer className="fixed bottom-0 inset-x-0 z-30 w-full bg-white/95 dark:bg-[#0D1829]/95 backdrop-blur-md border-t border-slate-200/70 dark:border-slate-800/80 px-5 pt-3 pb-[calc(1rem+var(--pulso-safe-bottom,env(safe-area-inset-bottom,12px)))] shadow-[0_-4px_20px_rgba(15,23,42,0.05)] lg:static lg:inset-auto lg:z-auto lg:w-full lg:bg-transparent lg:dark:bg-transparent lg:backdrop-blur-none lg:border-t lg:border-slate-100 lg:dark:border-slate-800 lg:px-0 lg:py-0 lg:pt-4 lg:mt-auto lg:shadow-none shrink-0">
      <div className="max-w-7xl mx-auto w-full flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 gap-y-2 lg:gap-4">
        {/* Back button shown at bottom on desktop only (mobile/APK uses top-left banner back arrow). */}
        {onBack && canBack && (
            <button
              type="button"
              onClick={onBack}
              disabled={!canBack || isSubmitting}
              aria-label={resolvedBackText}
              title={resolvedBackText}
              className={`hidden lg:inline-flex order-1 min-h-12 px-4 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 items-center justify-center gap-2 shrink-0 transition-colors focus-visible:outline-3 focus-visible:outline-blue-600 cursor-pointer ${
                isSubmitting ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              <ArrowLeft size={18} aria-hidden="true" />
              <span className="text-sm font-bold">{resolvedBackText}</span>
            </button>
        )}
        {showNote && <div className="hidden lg:flex order-3 lg:order-2 w-auto flex-1 items-center gap-1.5 text-xs leading-snug text-slate-500 dark:text-slate-400">
            <Info size={15} className="text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
            <span className="text-xs">{resolvedNote}</span>
          </div>}

        {/* Full-width pill CTA on mobile/APK; right-aligned button on desktop. */}
        <div className="order-2 lg:order-3 flex flex-1 lg:flex-none min-w-0 justify-end">
          <button
            type="button"
            onClick={onContinue}
            disabled={isContinueDisabled || isSubmitting}
            className={`w-full lg:w-auto h-[52px] lg:h-auto min-h-12 px-5 lg:px-7 text-[15px] lg:text-base rounded-full lg:rounded-xl font-heading font-bold flex items-center justify-center gap-2 shadow-xs transition-all focus-visible:outline-3 focus-visible:outline-blue-600 focus-visible:outline-offset-2 ${
              isSubmitting
                ? 'bg-[#ff6b00]/90 text-white cursor-wait shadow-xs'
                : !isContinueDisabled
                ? 'bg-[#ff6b00] hover:bg-[#ea580c] active:bg-[#c2410c] text-white shadow-md hover:shadow-lg hover:shadow-orange-500/25 active:scale-[0.98] cursor-pointer'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed shadow-none'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin text-white" aria-hidden="true" />
                <span>{t('reportWizard.nav.submitting', 'Submitting...')}</span>
              </>
            ) : (
              <>
                <span>{resolvedContinueText}</span>
                {isSubmit ? (
                  <Send size={16} aria-hidden="true" />
                ) : (
                  <ArrowRight size={16} aria-hidden="true" />
                )}
              </>
            )}
          </button>
        </div>
      </div>
    </footer>
  );
}
