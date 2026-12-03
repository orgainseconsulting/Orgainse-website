import { ChevronDown } from "lucide-react";

export const faqSchema = (faqs) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
});

export const AISummary = ({ text, className = "", dark = false }) => (
  <div data-testid="ai-summary" className={`max-w-3xl border-l-2 pl-4 ${dark ? "border-blue-400" : "border-blue-600"} ${className}`}>
    <p className={`text-[11px] font-bold uppercase tracking-[0.2em] ${dark ? "text-blue-300" : "text-blue-700"}`}>In short</p>
    <p className={`mt-1.5 text-sm sm:text-base leading-relaxed ${dark ? "text-slate-300" : "text-slate-700"}`}>{text}</p>
  </div>
);

export const PageFAQ = ({ faqs, title = "Frequently asked questions", id = "page" }) => (
  <section className="py-16" data-testid={`page-faq-${id}`}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
    <div className="max-w-4xl mx-auto px-6 lg:px-10">
      <p className="text-[11px] uppercase tracking-[0.24em] text-slate-500 mb-3">Answers</p>
      <h2 className="font-outfit text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-slate-900">{title}</h2>
      <div className="mt-8 border-y border-slate-200 divide-y divide-slate-200">
        {faqs.map((f, i) => (
          <details key={f.q} className="group" data-testid={`page-faq-item-${id}-${i}`}>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-outfit text-base sm:text-lg font-semibold text-slate-900" data-testid={`page-faq-question-${id}-${i}`}>
              <span className="min-w-0 break-words">{f.q}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <p className="pb-5 text-sm text-slate-600 leading-relaxed" data-testid={`page-faq-answer-${id}-${i}`}>{f.a}</p>
          </details>
        ))}
      </div>
    </div>
  </section>
);
