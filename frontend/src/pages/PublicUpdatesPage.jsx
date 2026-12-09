import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    ArrowRight,
    Calendar,
    ExternalLink,
    FileText,
    Megaphone,
    RefreshCw,
    ShieldCheck,
} from 'lucide-react';
import PublicationArticle from '../components/government/PublicationArticle';
import { getAuthUser } from '../utils/authSession';
import { useGovernmentData } from '../utils/governmentApi';
import { API_BASE_URL } from '../utils/apiBase';

const COPY = {
    en: {
        eyebrow: 'Caloocan City Engineering Department',
        updates: 'City updates',
        home: 'Back to Home',
        title: 'Official updates from the city',
        subtitle: 'Published announcements, road advisories, and public works notices from Caloocan City.',
        loading: 'Loading updates…',
        error: 'This update could not be loaded.',
        retry: 'Try again',
        empty: 'No public updates are available yet.',
        emptyHint: 'Official announcements, infrastructure advisories, and city engineering bulletins will appear here once published.',
        reportAction: 'Report a Problem',
        readMore: 'Read update',
        date: 'Published',
        related: 'About your report',
        signin: 'Sign in to see whether this update relates to your own report.',
        login: 'Resident sign in',
        private: 'Only you can see your report links here.',
        budget: 'Budget disclosure',
        noBudget: 'No budget amount is disclosed in this update.',
        caveat: 'A disclosed budget is a sourced public fact. It is not proof of actual spending or authority to spend.',
        source: 'Source',
        sourceDate: 'Source date',
        bids: 'View official bidding opportunities',
        translation: 'A reviewed Filipino translation has not been provided for this update. The original English content is shown.',
        report: 'Open my report',
        unchanged: 'Publication does not change your report status.',
        contextError: 'Your private report context could not be loaded. Try again.',
        noLink: 'No reviewed link to a report you own is currently recorded.',
        corrections: 'Corrections',
    },
    fil: {
        eyebrow: 'Tanggapan ng Inhinyero ng Lungsod ng Caloocan',
        updates: 'Mga update ng lungsod',
        home: 'Bumalik sa Home',
        title: 'Mga opisyal na update mula sa lungsod',
        subtitle: 'Mga inilathalang anunsiyo, abiso sa kalsada, at opisyal na balita mula sa Lungsod ng Caloocan.',
        loading: 'Kinukuha ang mga update…',
        error: 'Hindi makuha ang update na ito.',
        retry: 'Subukan muli',
        empty: 'Wala pang pampublikong update.',
        emptyHint: 'Lalabas dito ang mga opisyal na anunsiyo, abiso sa imprastraktura, at balita ng lungsod kapag nailathala na.',
        reportAction: 'Mag-ulat ng Problema',
        readMore: 'Basahin ang update',
        date: 'Inilathala',
        related: 'Tungkol sa iyong ulat',
        signin: 'Mag-sign in upang makita kung may kaugnayan ang update sa iyong sariling ulat.',
        login: 'Mag-sign in bilang residente',
        private: 'Ikaw lamang ang makakakita ng mga link sa iyong ulat dito.',
        budget: 'Impormasyon sa badyet',
        noBudget: 'Walang halagang badyet na inilathala sa update na ito.',
        caveat: 'Ang inilathalang badyet ay impormasyong mula sa tinukoy na opisyal na sanggunian. Hindi ito patunay ng aktuwal na gastos o awtoridad na gumastos.',
        source: 'Sanggunian',
        sourceDate: 'Petsa ng sanggunian',
        bids: 'Tingnan ang opisyal na mga paanyaya sa pag-bid',
        translation: 'Wala pang nasuring salin sa Filipino para sa update na ito. Ipinapakita ang orihinal na nilalaman sa English.',
        report: 'Buksan ang aking ulat',
        unchanged: 'Hindi binabago ng paglalathala ang status ng iyong ulat.',
        contextError: 'Hindi makuha ang pribadong kaugnayan sa iyong ulat. Subukan muli.',
        noLink: 'Walang naitalang nasuring kaugnayan sa ulat na pag-aari mo sa kasalukuyan.',
        corrections: 'Mga pagwawasto',
    },
};

const AMOUNT_LABELS = {
    approved_budget_for_contract: ['Approved budget for the contract (ABC)', 'Aprubadong badyet para sa kontrata (ABC)'],
    contract_award_amount: ['Awarded contract amount', 'Halaga ng iginawad na kontrata'],
    allocated_project_budget: ['Project allocation', 'Inilaang badyet sa proyekto'],
    maintenance_allocation: ['Maintenance allocation', 'Inilaang badyet sa pagpapanatili'],
};

export default function PublicUpdatesPage() {
    const { updateId } = useParams();
    const { i18n } = useTranslation();
    const [params] = useSearchParams();

    // Sync query param ?lang=fil|en with i18n on initial mount if specified
    useEffect(() => {
        const queryLang = params.get('lang');
        if (queryLang === 'fil' && !i18n.language?.startsWith('tl')) {
            void i18n.changeLanguage('tl');
        } else if (queryLang === 'en' && i18n.language?.startsWith('tl')) {
            void i18n.changeLanguage('en');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const isFilipino = i18n.language?.startsWith('tl') || i18n.language?.startsWith('fil');
    const language = isFilipino ? 'fil' : 'en';
    const copy = COPY[language];

    const user = getAuthUser();
    const resident = user?.role === 'resident';

    const { data, loading, error, reload } = useGovernmentData(`/api/announcements${updateId ? `/${updateId}` : ''}`);
    const context = useGovernmentData(updateId && resident ? `/api/announcements/${updateId}/my-report-context` : null);

    const formatDate = (value) =>
        new Date(value).toLocaleString(language === 'fil' ? 'fil-PH' : 'en-PH', {
            dateStyle: 'long',
            timeStyle: 'short',
        });

    const getTitle = (item) => (language === 'fil' && item.title_fil ? item.title_fil : item.title_en);
    const getExcerpt = (item) => {
        const raw = language === 'fil' && item.content_fil ? item.content_fil : item.content_en || '';
        return raw.length > 220 ? `${raw.slice(0, 220).trimEnd()}…` : raw;
    };

    return (
        <div
            className="min-h-screen min-h-[100dvh] flex flex-col bg-white dark:bg-black text-slate-900 dark:text-white transition-colors"
            lang={language === 'fil' ? 'fil' : 'en'}
        >
            {/* Page Header Band */}
            <section>
                <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-8 lg:px-12 xl:px-16 pt-3 pb-5 sm:pt-4 sm:pb-6">
                    <Link
                        to={updateId ? `/updates?lang=${language}` : '/resident-home'}
                        className="inline-flex items-center gap-1.5 min-h-[36px] text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#ff6b00] dark:hover:text-[#ff6b00] transition-colors mb-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] rounded-lg"
                    >
                        <ArrowLeft size={15} aria-hidden="true" />
                        <span>{updateId ? copy.updates : copy.home}</span>
                    </Link>

                    {!updateId && (
                        <div className="max-w-3xl">
                            <p className="text-[11px] sm:text-xs font-heading font-bold uppercase tracking-[0.08em] text-[#ff6b00] mb-1.5">
                                {copy.eyebrow}
                            </p>
                            <h1 className="font-heading font-black text-2xl sm:text-4xl text-[#0f2347] dark:text-white tracking-tight leading-tight">
                                {copy.title}
                            </h1>
                            <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                                {copy.subtitle}
                            </p>
                        </div>
                    )}
                </div>
            </section>

            {/* Main Content */}
            <main className={`flex-1 w-full max-w-[1760px] mx-auto px-4 sm:px-8 lg:px-12 xl:px-16 py-6 sm:py-10 ${!loading && !error && !updateId && !data?.length ? 'flex flex-col items-center justify-center' : ''}`}>
                {loading ? (
                    <div role="status" className="space-y-4">
                        <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{copy.loading}</p>
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                            {[1, 2, 3].map((i) => (
                                <div
                                    key={i}
                                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-5 space-y-3 animate-pulse"
                                >
                                    <div className="h-3 w-32 rounded bg-slate-200 dark:bg-slate-800" />
                                    <div className="h-5 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                                    <div className="h-3.5 w-full rounded bg-slate-200 dark:bg-slate-800" />
                                    <div className="h-3.5 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
                                </div>
                            ))}
                        </div>
                    </div>
                ) : error ? (
                    <section
                        role="alert"
                        className="max-w-xl rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/20 p-6 sm:p-8 space-y-4"
                    >
                        <h2 className="font-heading font-bold text-lg text-slate-900 dark:text-white">{copy.error}</h2>
                        <button
                            type="button"
                            onClick={reload}
                            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#ff6b00] hover:bg-[#e65c00] text-white text-sm font-heading font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
                        >
                            <RefreshCw size={15} aria-hidden="true" />
                            <span>{copy.retry}</span>
                        </button>
                    </section>
                ) : !updateId ? (
                    !data?.length ? (
                        <div className="w-full max-w-xl mx-auto py-8 sm:py-10 text-center">
                            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-orange-50 dark:bg-orange-950/40 border border-orange-200/70 dark:border-orange-900/50 text-[#ff6b00] mb-4">
                                <Megaphone size={22} aria-hidden="true" />
                            </div>
                            <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#0f2347] dark:text-white">
                                {copy.empty}
                            </h2>
                            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-md mx-auto">
                                {copy.emptyHint}
                            </p>
                        </div>
                    ) : (
                        <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 sm:gap-6">
                            {(data || []).map((item) => {
                                const imgSrc = item.image_url
                                    ? item.image_url.startsWith('/')
                                        ? `${API_BASE_URL}${item.image_url}`
                                        : item.image_url
                                    : null;
                                return (
                                    <li key={item.id} className="min-w-0">
                                        <Link
                                            to={`/updates/${item.id}?lang=${language}`}
                                            className="group flex flex-col h-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-orange-300 dark:hover:border-slate-700 shadow-2xs hover:shadow-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
                                        >
                                            {imgSrc ? (
                                                <img
                                                    src={imgSrc}
                                                    alt=""
                                                    loading="lazy"
                                                    className="w-full aspect-video object-cover bg-slate-100 dark:bg-slate-800"
                                                />
                                            ) : (
                                                <div className="aspect-video flex items-center justify-center bg-slate-50 dark:bg-slate-800/70 text-[#ff6b00]/80">
                                                    <Megaphone size={28} aria-hidden="true" />
                                                </div>
                                            )}
                                            <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                                                <div className="space-y-2">
                                                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                                                        {item.publication_format && (
                                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/40 text-[#b9380b] dark:text-orange-300 font-semibold">
                                                                {item.publication_format}
                                                            </span>
                                                        )}
                                                        <span className="inline-flex items-center gap-1">
                                                            <Calendar size={12} aria-hidden="true" />
                                                            {formatDate(item.published_at)}
                                                        </span>
                                                    </div>
                                                    <h2 className="font-heading font-bold text-base sm:text-lg text-[#0f2347] dark:text-white group-hover:text-[#ff6b00] transition-colors leading-snug break-words">
                                                        {getTitle(item)}
                                                    </h2>
                                                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                                                        {getExcerpt(item)}
                                                    </p>
                                                </div>
                                                <span className="inline-flex items-center gap-1.5 text-xs font-heading font-bold text-[#ff6b00]">
                                                    <span>{copy.readMore}</span>
                                                    <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                                                </span>
                                            </div>
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )
                ) : (
                    data && (
                        <article className="max-w-3xl space-y-8">
                            <PublicationArticle item={data} language={language} />

                            {/* Private Resident Report Context */}
                            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-5 sm:p-6 space-y-3">
                                <div className="flex items-center gap-2">
                                    <ShieldCheck size={18} className="text-[#ff6b00] shrink-0" aria-hidden="true" />
                                    <h2 className="font-heading font-bold text-base sm:text-lg text-[#0f2347] dark:text-white">
                                        {copy.related}
                                    </h2>
                                </div>
                                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">{copy.private}</p>
                                {resident ? (
                                    context.loading ? (
                                        <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{copy.loading}</p>
                                    ) : context.error ? (
                                        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                                            {copy.contextError}{' '}
                                            <button
                                                type="button"
                                                onClick={context.reload}
                                                className="underline font-semibold text-[#ff6b00] cursor-pointer"
                                            >
                                                {copy.retry}
                                            </button>
                                        </p>
                                    ) : (
                                        <div className="space-y-3">
                                            {context.data?.associated_reports?.length ? (
                                                <ul className="space-y-2">
                                                    {context.data.associated_reports.map((r) => (
                                                        <li
                                                            key={r.report_id}
                                                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                                        >
                                                            <p className="text-sm text-slate-700 dark:text-slate-200">
                                                                {language === 'fil' ? r.label_fil : r.label_en}
                                                            </p>
                                                            <Link
                                                                to={`/dashboard?tab=reports&reportId=${r.report_id}`}
                                                                className="inline-flex items-center gap-1 text-xs font-bold text-[#ff6b00] hover:underline whitespace-nowrap"
                                                            >
                                                                <span>{copy.report}: {r.ticket_id}</span>
                                                                <ArrowRight size={13} aria-hidden="true" />
                                                            </Link>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : (
                                                <p className="text-sm text-slate-600 dark:text-slate-300">{copy.noLink}</p>
                                            )}
                                            <p className="text-xs text-slate-500 dark:text-slate-400">{copy.unchanged}</p>
                                        </div>
                                    )
                                ) : (
                                    <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <p className="text-sm text-slate-600 dark:text-slate-300">{copy.signin}</p>
                                        <Link
                                            to={`/login?returnTo=${encodeURIComponent(`/updates/${data.id}?lang=${language}`)}`}
                                            className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-[#ff6b00] hover:bg-[#e65c00] text-white text-xs sm:text-sm font-heading font-bold whitespace-nowrap transition-colors"
                                        >
                                            {copy.login}
                                        </Link>
                                    </div>
                                )}
                            </section>

                            {/* Budget Disclosure */}
                            {data.budget_disclosure && (
                                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 sm:p-6 space-y-3">
                                    <div className="flex items-center gap-2">
                                        <FileText size={18} className="text-[#ff6b00] shrink-0" aria-hidden="true" />
                                        <h2 className="font-heading font-bold text-base sm:text-lg text-[#0f2347] dark:text-white">
                                            {copy.budget}
                                        </h2>
                                    </div>
                                    <p className="text-sm sm:text-base text-slate-800 dark:text-slate-100">
                                        <strong className="font-heading font-extrabold">
                                            {Number(data.budget_disclosure.amount).toLocaleString(
                                                language === 'fil' ? 'fil-PH' : 'en-PH',
                                                { style: 'currency', currency: data.budget_disclosure.currency }
                                            )}
                                        </strong>{' '}
                                        · {AMOUNT_LABELS[data.budget_disclosure.amount_type]?.[language === 'fil' ? 1 : 0] || data.budget_disclosure.amount_type}
                                    </p>
                                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                                        {copy.source}:{' '}
                                        <a
                                            href={data.budget_disclosure.source_url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 font-semibold text-[#ff6b00] underline underline-offset-2"
                                        >
                                            <span>{data.budget_disclosure.source_label}</span>
                                            <ExternalLink size={13} aria-hidden="true" />
                                        </a>
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">
                                        {copy.sourceDate}: {data.budget_disclosure.source_date}
                                    </p>
                                    {data.budget_disclosure.scope_caveat && (
                                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                                            {data.budget_disclosure.scope_caveat}
                                        </p>
                                    )}
                                    <p className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200/80 dark:border-slate-800 pt-3">
                                        {copy.caveat}
                                    </p>
                                    <a
                                        href="https://caloocancity.gov.ph/invitation-to-bid/"
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#ff6b00] hover:underline"
                                    >
                                        <span>{copy.bids}</span>
                                        <ExternalLink size={14} aria-hidden="true" />
                                    </a>
                                </section>
                            )}

                            {/* Corrections */}
                            {data.corrections?.length > 0 && (
                                <section className="border-t border-slate-200 dark:border-slate-800 pt-6 space-y-3">
                                    <h2 className="font-heading font-bold text-base sm:text-lg text-[#0f2347] dark:text-white">
                                        {copy.corrections}
                                    </h2>
                                    <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc pl-5">
                                        {data.corrections.map((c, i) => (
                                            <li key={i}>
                                                {c.summary} · <span className="text-slate-500 dark:text-slate-400">{formatDate(c.created_at)}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                        </article>
                    )
                )}
            </main>
        </div>
    );
}
