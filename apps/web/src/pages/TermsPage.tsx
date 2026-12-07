import { WYOMING_ON_MAIN_SITE as WY } from '../lib/scope';

export default function TermsPage() {
  return (
    <div className="page">
      <h1>Terms of Use</h1>
      <p className="small">Last updated: July 7, 2026</p>

      <p>By using DineSafeSD, you agree to these terms.</p>

      <h2>Informational purposes only</h2>
      <p>
        DineSafeSD displays restaurant health inspection data published as public record by the{' '}
        {WY
          ? 'South Dakota Department of Health, the City of Sioux Falls Health Department and the Wyoming Department of Agriculture.'
          : 'South Dakota Department of Health and the City of Sioux Falls Health Department.'}
        Inspection results are a snapshot in time: violations may have been corrected on-site,
        scores may have changed since the last inspection shown, and data entry or collection
        errors in the underlying government sources are possible. The app is provided for
        informational purposes only and is not a substitute for official records. For
        authoritative information, contact the relevant health department.
      </p>

      <h2>No warranties</h2>
      <p>
        The app and its data are provided &quot;as is&quot; without warranty of any kind. We do
        not guarantee the accuracy, completeness, or timeliness of any information shown, and
        we are not liable for decisions made based on it.
      </p>

      <h2>Not affiliated with government</h2>
      <p>
        DineSafeSD is an independent app and is not affiliated with, endorsed by, or operated by
        the State of South Dakota, {WY ? 'the State of Wyoming, ' : ''}the City of Sioux Falls, or any
        government agency.
      </p>

      <h2>Acceptable use</h2>
      <p>
        You may not use the app or its data to harass restaurant owners or staff, or scrape the
        service in a way that degrades it for others.
      </p>

      <h2>Contact</h2>
      <p>
        Questions? Email{' '}
        <a href="mailto:support@dinesafesd.com">support@dinesafesd.com</a>.
      </p>
    </div>
  );
}
