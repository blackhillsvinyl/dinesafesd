import { WYOMING_ON_MAIN_SITE as WY } from '../lib/scope';

export default function SupportPage() {
  return (
    <div className="page">
      <h1>Support</h1>
      <p>
        Found a problem, have a question, or spotted incorrect data? Email{' '}
        <a href="mailto:support@dinesafesd.com">support@dinesafesd.com</a> and include
        the restaurant name and city if your question is about a specific listing.
      </p>

      <h2>About the data</h2>
      <p>
        {WY
          ? 'Inspection results come directly from the South Dakota Department of Health, the City of Sioux Falls Health Department and the Wyoming Department of Agriculture, and are refreshed daily. If a result looks wrong, it may reflect the most recent official record — you can verify with the source agency.'
          : 'Inspection results come directly from the South Dakota Department of Health and the City of Sioux Falls Health Department and are refreshed daily. If a score looks wrong, it may reflect the most recent official record — you can verify with the source agency.'}
      </p>

      <h2>Restaurant owners</h2>
      <p>
        If you believe your restaurant&apos;s listing is inaccurate, email us with details and
        we&apos;ll investigate. Corrections to the underlying inspection record must be made
        through your health department.
      </p>
    </div>
  );
}
