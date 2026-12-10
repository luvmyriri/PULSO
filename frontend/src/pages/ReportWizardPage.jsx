import { NativeLanguagePicker } from '../components/mobile/NativeAppHeader';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGoogleMaps } from '../contexts/GoogleMapsContext';
import { finishReportIntake, locationEvidence, hasReportLocation, isReportCameraPhoto, submitReportIntake, pendingReportIntake, recoverReportIntake } from '../utils/reportIntake';
import useResidentReportDraft, {useReportDraftPrincipal} from '../hooks/useResidentReportDraft';
import {packResidentPhoto,unpackResidentPhoto,reportDraftPrincipal} from '../utils/residentReportDraft';
import ResidentDraftStatus from '../components/report-wizard/ResidentDraftStatus';
import { API_BASE_URL } from '../utils/apiBase';
import { getStoredToken, getStoredUser } from '../utils/auth';
import { useAndroidBack } from '../utils/nativeAndroid';
import { isNativeAndroid } from '../utils/appContext';

import Branding from '../components/Branding';
import ThemeToggle from '../components/ThemeToggle';
import WizardSidebar, { REPORT_STEPS } from '../components/report-wizard/WizardSidebar';
import Step1CategoryEmergency, { parseSelectedCategoryIds } from '../components/report-wizard/Step1CategoryEmergency';
import Step2CameraLocation from '../components/report-wizard/Step2CameraLocation';
import Step4DetailsDuplicate from '../components/report-wizard/Step4DetailsDuplicate';
import Step5ContactPreferences from '../components/report-wizard/Step5ContactPreferences';
import Step6ReviewConsent from '../components/report-wizard/Step6ReviewConsent';
import { Home, ArrowLeft } from 'lucide-react';
import './Login.css';

function wizardForm(data) {
  const saved=data?.formData || {}, savedLocation=saved.location || {};
  const restored=unpackResidentPhoto(isReportCameraPhoto(data?.photo?.provenance) ? data.photo : null);
  const rawArea=savedLocation.barangay;
  const area=typeof rawArea==='string'?rawArea:rawArea?.name || rawArea?.displayName || '';
  return {
    category:typeof saved.category==='string'?saved.category:'',
    location:{lat:null,lng:null,address:'',landmark:'',isInCaloocan:false,...savedLocation,
      barangay:area},
    evidence:{file:restored.file,previewUrl:restored.file?URL.createObjectURL(restored.file):null,
      fileName:restored.file?.name || '',fileSize:restored.file?.size || 0,mimeType:restored.file?.type || '',
      ...restored.provenance,aiCategorySuggestion:saved.evidence?.aiCategorySuggestion || null,
      aiConfidence:saved.evidence?.aiConfidence || null,isAiScanning:false},
    details:{description:'',urgency:'medium',...saved.details},
    contact:{type:'notify',name:'',email:'',phone:'',...saved.contact},
  };
}

export default function ReportWizardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  // Centralized Google Maps API loader state
  const { isLoaded: isMapLoaded } = useGoogleMaps();

  const firstStepRequested=useRef(Boolean(location.state?.startAtStepOne));
  const [currentStep,setCurrentStep]=useState(1);
  const [maxStepReached,setMaxStepReached]=useState(1);
  const [isSubmitting,setIsSubmitting]=useState(false);
  const [announcement,setAnnouncement]=useState('');
  const [submissionError,setSubmissionError]=useState(null);
  const [isHelpGuideOpen,setIsHelpGuideOpen]=useState(false);
  const [pendingSubmission,setPendingSubmission]=useState(false);
  const [formData,setFormData]=useState(()=>wizardForm(null));
  const lastAiPrefillRef = useRef({ category: null, description: '' });
  const principal=useReportDraftPrincipal();
  const stepSection=useRef(null);
  const {category,location:issueLocation,details,contact,evidence}=formData;
  const storedEvidence=useMemo(()=>({source:evidence.source,capturedAt:evidence.capturedAt,
    photoDeviceFix:evidence.photoDeviceFix,photoLocationRequest:evidence.photoLocationRequest,
    aiCategorySuggestion:evidence.aiCategorySuggestion,aiConfidence:evidence.aiConfidence}),
    [evidence.source,evidence.capturedAt,evidence.photoDeviceFix,evidence.photoLocationRequest,evidence.aiCategorySuggestion,evidence.aiConfidence]);
  const draftData=useMemo(()=>({currentStep,maxStepReached,
    formData:{category,location:issueLocation,details,contact,evidence:storedEvidence},
    photo:packResidentPhoto(evidence.file,storedEvidence)}),
    [currentStep,maxStepReached,category,issueLocation,details,contact,storedEvidence,evidence.file]);
  const restoreDraft=useCallback(value=>{
    const restored=wizardForm(value);
    setFormData(restored);
    setCurrentStep(firstStepRequested.current || !restored.evidence.file ? 1 : Math.min(5,Math.max(1,Number(value?.currentStep)||1)));
    setMaxStepReached(Math.min(5,Math.max(1,Number(value?.maxStepReached)||1)));
    setAnnouncement('');
    if(value)firstStepRequested.current=false;
  },[]);
  const draft=useResidentReportDraft({kind:'wizard',principal,data:draftData,restore:restoreDraft,
    hasContent:Boolean(evidence.file||category||details.description||contact.name||contact.email||contact.phone)});
  useEffect(()=>{
    const check=()=>{try{setPendingSubmission(Boolean(pendingReportIntake('wizard',getStoredToken())));}
      catch(error){setPendingSubmission(true);setSubmissionError(error.message);}};
    check();window.addEventListener('storage',check);window.addEventListener('pulso-intake-state',check);
    return()=>{window.removeEventListener('storage',check);window.removeEventListener('pulso-intake-state',check);};
  },[principal]);
  useEffect(()=>{if(draft.ready&&!pendingSubmission)stepSection.current?.focus({preventScroll:true});},[draft.ready,pendingSubmission,currentStep]);
  useEffect(()=>{
    const url=formData.evidence.previewUrl;
    return()=>{if(url?.startsWith('blob:'))URL.revokeObjectURL(url);};
  },[formData.evidence.previewUrl]);
  useEffect(()=>{
    if(!location.state?.startAtStepOne)return;
    const state={...location.state};delete state.startAtStepOne;
    navigate({pathname:location.pathname,search:location.search,hash:location.hash},{replace:true,state});
  },[location,navigate]);

  // Retain account-scoped photo drafts before native or web header navigation.
  async function handleHeaderNavigation(event) {
    event.preventDefault();
    if (isSubmitting || draft.locked || pendingSubmission) return;
    const destination = event.currentTarget.getAttribute('href') || '/';
    try {
      await draft.flush();
      navigate(destination);
    } catch (error) {
      setSubmissionError(error.message || t('residentDraft.save_error'));
    }
  }

  // Step Navigation
  const goToNextStep = () => {
    if(draft.locked||pendingSubmission)return;
    if (currentStep < 5) {
      const next = currentStep + 1;
      setCurrentStep(next);
      setMaxStepReached(prev => Math.max(prev, next));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setAnnouncement(`Step ${next} of 5`);
    }
  };

  const cameFromLogin = useMemo(
    () => new URLSearchParams(location.search).get('from') === 'login',
    [location.search],
  );

  const goToPreviousStep = () => {
    if (currentStep > 1) {
      const prev = currentStep - 1;
      setCurrentStep(prev);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setAnnouncement(`Step ${prev} of 5`);
    } else if (cameFromLogin) {
      navigate('/login', { replace: true });
    } else if (isNativeAndroid()) {
      navigate('/', { replace: true });
    } else {
      const enteredAsGuest = new URLSearchParams(location.search).get('source') === 'guest';
      const isResident = Boolean(getStoredToken()) && getStoredUser()?.role === 'resident';
      navigate(enteredAsGuest ? '/login' : isResident ? '/dashboard' : '/resident-home');
    }
  };

  useAndroidBack(isHelpGuideOpen, 30, () => setIsHelpGuideOpen(false));
  useAndroidBack(isSubmitting, 10, () => {});
  useAndroidBack(currentStep > 1 || cameFromLogin, 0, goToPreviousStep);

  const jumpToStep = (stepNumber) => {
    if(draft.locked||pendingSubmission)return;
    if (stepNumber >= 1 && stepNumber <= 5 && stepNumber <= maxStepReached) {
      setCurrentStep(stepNumber);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setAnnouncement(`Step ${stepNumber} of 5`);
    }
  };

  // Final Atomic Report Submission
  const acceptReceipt=async(lastSuccessData,token)=>{
    if(reportDraftPrincipal(getStoredToken(),getStoredUser())!==principal)throw new Error('The account changed. Recover the original report from its original account.');
    finishReportIntake('wizard',token);
    let draftCleanupWarning=false;
    try{await draft.clear({confirmed:true});}catch{draftCleanupWarning=true;}
    if(reportDraftPrincipal(getStoredToken(),getStoredUser())!==principal)throw new Error(t('residentDraft.accountChanged'));
    setPendingSubmission(false);
    navigate('/report/success',{state:{ticketId:lastSuccessData.ticket_id,
      trackingToken:lastSuccessData.tracking_token,trackingUrl:lastSuccessData.tracking_url,
      category:(lastSuccessData.categories||[lastSuccessData.category]).join(' + '),
      locationString:lastSuccessData.location_string,createdAt:lastSuccessData.created_at || null,
      reporterType:lastSuccessData.reporter_type,report:lastSuccessData,draftCleanupWarning}});
  };
  const handleRecover=async()=>{
    if(isSubmitting)return;setIsSubmitting(true);setSubmissionError(null);
    try{const token=getStoredToken();const receipt=await recoverReportIntake({token,apiBase:API_BASE_URL,draftKey:'wizard'});await acceptReceipt(receipt,token);}
    catch(error){setSubmissionError(error.message);try{setPendingSubmission(Boolean(pendingReportIntake('wizard',getStoredToken())));}catch{setPendingSubmission(true);}}
    finally{setIsSubmitting(false);}
  };
  const handleSubmitReport = async () => {
    if (isSubmitting || draft.locked || pendingSubmission) return;
    if (!hasReportLocation(formData.location) || formData.location.isInCaloocan === false) {
      setCurrentStep(1);
      setSubmissionError(t('reportAutomation.locationMissing'));
      return;
    }
    const evidenceFile = formData.evidence.file;
    if (!evidenceFile || !isReportCameraPhoto(formData.evidence)) {
      setCurrentStep(1);
      setSubmissionError(t('residentDraft.livePhotoRequired'));
      return;
    }
    setIsSubmitting(true);
    setSubmissionError(null);
    const submissionToken=getStoredToken();

    try {
      await draft.flush();
      if(reportDraftPrincipal(getStoredToken(),getStoredUser())!==principal)throw new Error(t('residentDraft.accountChanged'));
      const selectedCats = parseSelectedCategoryIds(formData.category);
      const categoriesToSubmit = selectedCats.length > 0 ? selectedCats.slice(0, 3) : [formData.category || 'Roads & Bridges'];
      const token = submissionToken;

      const lastSuccessData = await submitReportIntake({
        fields: {
          category: categoriesToSubmit[0], categories: categoriesToSubmit,
          description: formData.details.description,
          lat: formData.location.lat, lng: formData.location.lng,
          location_string: [formData.location.address, formData.location.landmark?.trim()].filter(Boolean).join(' · '),
          location_barangay: formData.location.barangay || '',
          location_metadata: locationEvidence(formData.location, formData.evidence),
          urgency: formData.details.urgency || 'medium',
          reporter_name: formData.contact?.name?.trim(),
          contact_email: formData.contact?.email, contact_phone: formData.contact?.phone,
          submission_source: token ? 'web_resident' : 'web_guest',
        },
        image: evidenceFile, token, apiBase: API_BASE_URL, draftKey: 'wizard',
      });
      await acceptReceipt(lastSuccessData,token);
    } catch (err) {
      console.error('Submission network error:', err);
      setSubmissionError(err.message || 'An unexpected network error occurred. Your draft remains safely preserved.');
      try{setPendingSubmission(Boolean(pendingReportIntake('wizard',getStoredToken())));}catch{setPendingSubmission(true);}
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentStepObj = REPORT_STEPS.find(s => s.id === currentStep) || REPORT_STEPS[0];
  const currentStepName = t(`reportWizard.steps.${currentStepObj.key}`, currentStepObj.defaultLabel);

  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isMobileAppLayout = isNativeAndroid() || isMobileViewport;

  useEffect(() => {
    if (typeof document === 'undefined' || !isMobileAppLayout) return undefined;
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    const prevBodyBg = document.body.style.backgroundColor;
    document.documentElement.style.backgroundColor = '#081B2E';
    document.body.style.backgroundColor = '#081B2E';
    return () => {
      document.documentElement.style.backgroundColor = prevHtmlBg;
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, [isMobileAppLayout]);

  return (
    <div className={`relative ${
      isMobileAppLayout
        ? 'min-h-screen h-[100dvh] max-h-[100dvh] bg-[#081B2E] overflow-hidden'
        : 'min-h-screen bg-[#f4f7fb] dark:bg-[#0b1120]'
    } text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-300`}>
      {/* Screen Reader Live Region */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {/* Mobile / APK Top Controls (Back Arrow + Language Dropdown + Appearance Toggle) */}
      {isMobileAppLayout && (
        <>
          <button
            type="button"
            onClick={goToPreviousStep}
            disabled={isSubmitting}
            aria-label={currentStep > 1 ? t('reportWizard.shell.back', 'Back') : cameFromLogin ? 'Back to login' : 'Back to home'}
            title={currentStep > 1 ? t('reportWizard.shell.back', 'Back') : cameFromLogin ? 'Back to login' : 'Back to home'}
            className="absolute left-4 sm:left-8 top-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+0.65rem)] z-40 inline-flex items-center justify-center w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 border border-white/20 text-white backdrop-blur-xs transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] disabled:opacity-50"
          >
            <ArrowLeft size={20} strokeWidth={2.25} aria-hidden="true" />
          </button>
          <div className="absolute right-4 sm:right-8 top-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+0.65rem)] z-40 flex items-center gap-1.5">
            <div className="pulso-banner-language">
              <NativeLanguagePicker />
            </div>
            <div className="pulso-banner-theme-toggle">
              <ThemeToggle singleIcon />
            </div>
          </div>
        </>
      )}

      {/* Mobile / APK Bonifacio Monument Banner + PULSO Wordmark + 5-Step Progress Bar */}
      {isMobileAppLayout ? (
        <header className="pulso-mobile-hero-banner relative z-10 w-full shrink-0 min-h-[clamp(145px,22dvh,195px)] flex flex-col justify-end overflow-hidden bg-[#081B2E] px-4 min-[375px]:px-5 pt-[calc(var(--pulso-safe-top,env(safe-area-inset-top,16px))+3.5rem)] pb-9 min-[375px]:pb-11 text-center text-white">
          <img
            src="/resident-hero/native-bonifacio-monument.webp"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full max-w-none scale-[1.02] object-cover object-center opacity-50 select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#081B2E]/55 via-[#0B2540]/65 to-[#081B2E]/92"
          />

          <div className="relative z-10 flex flex-col items-center">
            <div className="inline-flex flex-col items-center" aria-label="PULSO">
              <div className="text-[34px] leading-[0.9] tracking-[-0.03em] font-heading font-black text-white inline-flex items-center select-none">
                <span>PULS</span>
                <span className="sr-only">O</span>
                <svg
                  viewBox="0 0 88 104"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                  className="h-[0.92em] w-auto ml-[0.03em] translate-y-[0.05em] shrink-0"
                >
                  <defs>
                    <linearGradient id="pulsoRepPinGrad" x1="16" y1="8" x2="72" y2="96" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#ff7b00" />
                      <stop offset="100%" stopColor="#f25c00" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M44 4C21.9 4 4 21.9 4 44C4 69.8 34.4 95.6 41.9 101.6C43.1 102.6 44.9 102.6 46.1 101.6C53.6 95.6 84 69.8 84 44C84 21.9 66.1 4 44 4Z"
                    fill="url(#pulsoRepPinGrad)"
                  />
                  <circle cx="44" cy="42" r="20.5" fill="#ffffff" />
                  <path
                    d="M27.5 42H33.5L37.5 30.5L42.8 53.5L47.5 36.5L51 45L54.2 42H60.5"
                    stroke="#ff6b00"
                    strokeWidth="4.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <svg
                viewBox="0 0 360 22"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                className="w-[130px] h-auto mt-1"
              >
                <path
                  d="M4 18C74 7 244 10 356 4C266 15 96 15 4 18Z"
                  fill="#ff6b00"
                />
              </svg>
            </div>

            <nav aria-label="Report progress steps" className="mt-5 w-full max-w-[440px]">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-bold uppercase tracking-wider text-[#ff8a3d]">
                  {t('reportWizard.stepCountUppercase', 'STEP {{current}} OF {{total}}', { current: currentStep, total: 5 })}
                </span>
                <span className="font-semibold text-white/95 truncate max-w-[200px]">
                  {currentStepName}
                </span>
              </div>
              <div
                className="grid grid-cols-5 gap-1.5 w-full"
                role="progressbar"
                aria-valuenow={currentStep}
                aria-valuemin={1}
                aria-valuemax={5}
                aria-valuetext={`Step ${currentStep} of 5: ${currentStepName}`}
              >
                {REPORT_STEPS.map((step) => {
                  const isPassedOrCurrent = step.id <= currentStep;
                  const isCurrent = step.id === currentStep;
                  const label = t(`reportWizard.steps.${step.key}`, step.defaultLabel);
                  return (
                    <div
                      key={step.id}
                      title={`${step.id}. ${label}`}
                      aria-label={`Step ${step.id}: ${label}${isCurrent ? ' (current step)' : ''}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        isPassedOrCurrent ? 'bg-[#ff6b00]' : 'bg-white/25'
                      }`}
                    />
                  );
                })}
              </div>
            </nav>
          </div>
        </header>
      ) : (
        <header className="relative z-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-2.5 sm:pt-3.5 w-full flex justify-between items-center gap-3">
        {/* Logo on top-left linking to home */}
        <Link
          to="/resident-home"
          onClick={handleHeaderNavigation}
          className="flex min-w-0 flex-1 items-center gap-2 group transition-opacity hover:opacity-90 cursor-pointer"
          title="Caloocan City PULSO Home"
        >
          <Branding size="h-8 w-8 sm:h-9 sm:w-9" className="min-w-0 max-w-full" />
        </Link>

        {/* Right side: Theme Toggle & Home Navigation */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <ThemeToggle />
          <Link
            to="/resident-home"
            onClick={handleHeaderNavigation}
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/90 dark:bg-slate-800/90 hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-[#ff6b00] dark:hover:text-[#ff6b00] border border-slate-200/90 dark:border-slate-700 text-xs font-bold transition-all shadow-2xs cursor-pointer"
            title="Return to Home Section"
            aria-label="Home"
          >
            <Home size={14} className="text-[#ff6b00]" />
            <span className="hidden sm:inline">Home</span>
          </Link>
        </div>
      </header>
      )}

      {/* Main Responsive Container (Rounded Bottom Sheet on Mobile/APK, 2-Column Workspace on Desktop) */}
      <main className={isMobileAppLayout
        ? 'relative z-20 -mt-6 flex-1 min-h-0 w-full bg-white dark:bg-[#0D1829] rounded-t-[32px] px-5 pt-6 pb-[calc(5.75rem+var(--pulso-safe-bottom,env(safe-area-inset-bottom,12px)))] flex flex-col overflow-y-auto'
        : 'max-w-7xl min-w-0 w-full mx-auto px-3 sm:px-6 pt-2 sm:pt-3 pb-[calc(9rem+env(safe-area-inset-bottom))] lg:pb-6 flex flex-col'
      }>
        <div className={isMobileAppLayout ? 'w-full max-w-[520px] mx-auto flex-1 flex flex-col' : 'contents'}>
        <ResidentDraftStatus draft={draft} pending={pendingSubmission} recovering={isSubmitting} onRecover={handleRecover}/>
        {submissionError&&<p role="alert" className="text-sm text-red-700 dark:text-red-300 py-2">{submissionError}</p>}
        <fieldset disabled={draft.locked||pendingSubmission||isSubmitting} className={draft.ready&&!pendingSubmission?'contents':'hidden'} aria-label={t('residentDraft.editing')}>
        {/* Global Submission Error Callout */}
        {submissionError && (
          <aside aria-label="Error announcement" className="mb-3 p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-xs sm:text-sm text-red-800 dark:text-red-300 shadow-xs">
            <p className="font-bold">Notice:</p>
            <p>{submissionError}</p>
          </aside>
        )}

        {/* Two-Column Layout (Desktop) */}
        <div className="flex-1 w-full flex flex-col lg:flex-row lg:items-start gap-4 lg:gap-6">
          {/* Left Column: Persistent Desktop Sidebar */}
          <WizardSidebar
            currentStep={currentStep}
            onOpenHelpGuide={() => setIsHelpGuideOpen(true)}
          />

          {/* Right Column: Rounded Main Card (Transparent inside bottom sheet on Mobile/APK) */}
          {draft.ready&&!pendingSubmission&&<section
            ref={stepSection} tabIndex={-1}
            aria-label={`Step ${currentStep} form content`}
            className={isMobileAppLayout
              ? 'min-w-0 w-full flex-1 flex flex-col justify-between bg-transparent border-0 p-0 shadow-none focus:outline-none'
              : 'lg:flex-1 min-w-0 w-full lg:min-h-[540px] rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-5 md:p-6 shadow-2xs flex flex-col justify-between focus:outline-none'
            }
          >
            {draft.ready && !pendingSubmission && currentStep === 1 && (
              <Step2CameraLocation
                isMapLoaded={isMapLoaded}
                evidenceData={formData.evidence}
                locationData={formData.location}
                category={formData.category}
                onEvidenceChange={(ev) => {
                  setFormData(p => {
                    const resolvedEv = typeof ev === 'function' ? ev(p.evidence) : ev;
                    const updated = { ...p, evidence: resolvedEv };
                    const prevAiDesc = p.evidence?.autoDescription || lastAiPrefillRef.current.description;
                    const prevAiCat = p.evidence?.aiCategorySuggestion || lastAiPrefillRef.current.category;
                    if (resolvedEv?.autoDescription && (!p.details.description || p.details.description === prevAiDesc)) {
                      updated.details = {
                        ...p.details,
                        description: resolvedEv.autoDescription,
                        urgency: resolvedEv.urgency || p.details.urgency || 'medium',
                      };
                      lastAiPrefillRef.current.description = resolvedEv.autoDescription;
                    }
                    if (resolvedEv?.aiCategorySuggestion && (!p.category || p.category === prevAiCat)) {
                      updated.category = resolvedEv.aiCategorySuggestion;
                      lastAiPrefillRef.current.category = resolvedEv.aiCategorySuggestion;
                    }
                    return updated;
                  });
                }}
                onLocationChange={(loc) => setFormData(p => {
                  const nextLoc = typeof loc === 'function' ? loc(p.location) : loc;
                  if (!nextLoc) return p;
                  const rawB = nextLoc.barangay;
                  const cleanB = (typeof rawB === 'object' && rawB !== null)
                    ? (rawB.name || rawB.displayName || '')
                    : (typeof rawB === 'string' ? rawB : '');
                  return {
                    ...p,
                    location: {
                      ...nextLoc,
                      barangay: cleanB,
                    },
                  };
                })}
                onBack={goToPreviousStep}
                onContinue={goToNextStep}
              />
            )}

            {currentStep === 2 && (
              <Step1CategoryEmergency
                selectedCategory={formData.category}
                onSelectCategory={(cat) => setFormData(p => ({ ...p, category: cat }))}
                onContinue={goToNextStep}
                onBack={goToPreviousStep}
                isGuideModalOpen={isHelpGuideOpen}
                onCloseGuideModal={() => setIsHelpGuideOpen(false)}
                onOpenGuideModal={() => setIsHelpGuideOpen(true)}
              />
            )}

            {currentStep === 3 && (
              <Step4DetailsDuplicate
                detailsData={formData.details}
                locationData={formData.location}
                category={formData.category}
                evidenceData={formData.evidence}
                onDetailsChange={(det) => setFormData(p => ({ ...p, details: det }))}
                onBack={goToPreviousStep}
                onContinue={goToNextStep}
              />
            )}

            {currentStep === 4 && (
              <Step5ContactPreferences
                contactData={formData.contact}
                onContactChange={(cnt) => setFormData(p => ({ ...p, contact: cnt }))}
                onBack={goToPreviousStep}
                onContinue={goToNextStep}
              />
            )}

            {currentStep === 5 && (
              <Step6ReviewConsent
                formData={formData}
                isSubmitting={isSubmitting}
                onJumpToStep={jumpToStep}
                onBack={goToPreviousStep}
                onSubmit={handleSubmitReport}
              />
            )}
          </section>}
        </div>
        </fieldset>
        </div>
      </main>
    </div>
  );
}
