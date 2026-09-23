import type { PrivacyNotice } from '../api';

/** The notice's words, section by section, as the server holds them. */
export default function PrivacyNoticeText({ notice }: { notice: PrivacyNotice }) {
  return (
    <>
      {notice.sections.map((section) => (
        <section className="editorial-band editorial-settings-panel" key={section.heading}>
          <div className="editorial-section-header">
            <h2 className="editorial-section-title">{section.heading}</h2>
          </div>
          {section.paragraphs.map((paragraph) => (
            <p className="editorial-briefing__summary" key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
    </>
  );
}
