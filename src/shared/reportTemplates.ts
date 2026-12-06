const reportNarrative = `# {{title}}

## Summary

{{note}}

## Steps to reproduce

{{steps}}

## Expected result

{{expected}}

## Actual result

{{actual}}

## Environment

{{environment_block}}`;

const trackerReport = `${reportNarrative}

## Details

- Severity: {{severity}}
- Attachments: {{attachments}}`;

export const defaultReportTemplates: Record<string, string> = {
  'Quick Report': reportNarrative.replace('# {{title}}', '# [{{severity}}] {{title}}'),
  'Full Bug Report': `${trackerReport}
- Entry type: {{entry_type}}
- Status: {{status}}
- Reported: {{reported}}
- Issue ID: {{issue_id}}`,
  'Linear Format': trackerReport,
  'Jira Format': trackerReport
};
