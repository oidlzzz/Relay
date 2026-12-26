import type { Agent, Status, Task } from '../shared/types.js'

// Intentionally fictional examples. The prefix and first log let a new user remove
// untouched examples without affecting a task they approved, retried or created.
const topics = [
  'onboarding flow',
  'search filters',
  'mobile navigation',
  'billing portal',
  'public changelog',
  'design system',
  'desktop notifications',
  'account settings',
  'localization rollout',
  'help center',
  'data export',
  'accessibility review',
  'usage report',
  'calendar sync',
  'feedback inbox',
  'workspace switcher',
  'release checklist',
  'dashboard layout',
  'documentation site',
  'API client',
  'theme editor',
  'team invitations',
  'first-run tour',
  'email preferences',
]
const examples: [string, Agent, Status][] = [
  ['Summarize weekly team sync', 'summary', 'completed'],
  ['Extract launch action items', 'checklist', 'pending'],
  ['Tag customer feedback', 'keywords', 'completed'],
  ['Prepare release checklist', 'checklist', 'scheduled'],
  ['Review onboarding notes', 'summary', 'failed'],
  ['Organize sprint handoff', 'checklist', 'completed'],
  ['Summarize design review', 'summary', 'pending'],
  ['Identify support trends', 'keywords', 'completed'],
]
const sources = [
  'The team reviewed the new onboarding flow. Launch is planned for Thursday. The mobile layout is ready, but support still needs a walkthrough. Maya will record a short demo before launch.',
  'Maya will finalize the landing page by Wednesday. Ben needs to check the mobile layout. Send the launch announcement after the review. Schedule a follow-up for Friday.',
  'Customers want faster search and keyboard shortcuts. Search results sometimes load slowly. Several people requested shortcuts for filters and more reliable search on mobile.',
  'Run the release tests. Verify the database backup. Update the changelog. Notify the support team before publishing.',
  'The onboarding demo needs a shorter welcome screen. New users had trouble finding the import button. A walkthrough is scheduled for Friday.',
  'Publish the sprint report. Transfer the open issues to the next sprint. Confirm owners for the remaining design work.',
  'The design review covered spacing, typography and contrast. The team approved the new navigation and requested larger hit targets on mobile.',
  'Support requests focus on notifications, billing, login and account recovery. Billing questions increased after the invoice change. Notification preferences need clearer language.',
]
const outputs = [
  'Launch is planned for Thursday. The mobile layout is ready, but support still needs a walkthrough. Maya will record a short demo before launch.',
  '',
  'search, shortcuts, customers, filters, mobile',
  '',
  '',
  '- [ ] Publish the sprint report.\n- [ ] Transfer the open issues to the next sprint.\n- [ ] Confirm owners for the remaining design work.',
  '',
  'billing, notifications, login, account recovery, invoice',
]
export function samples(now = Date.now()): Task[] {
  const rows: Task[] = []
  const counts = [8, 11, 6, 9, 4, 7, 3, 5, 2, 4, 3, 1, 4, 2]
  counts.forEach((count, day) => {
    for (let i = 0; i < count; i++) {
      const index = rows.length
      const date = new Date(now)
      date.setDate(date.getDate() - day)
      if (day) date.setHours(19 - i, (i * 23) % 60, 0, 0)
      else
        date.setTime(
          now -
            Math.min(
              [2, 8, 16, 24, 43, 64, 94, 116][i] * 60000,
              ((now - new Date(now).setHours(0, 0, 0, 0)) * (i + 1)) / 9,
            ),
        )
      const createdAt = Math.floor(date.getTime())
      const topic = topics[index % topics.length]
      const kind: Agent = (
        [
          'summary',
          'keywords',
          'summary',
          'checklist',
          'checklist',
          'summary',
          'keywords',
          'summary',
          'checklist',
        ] as const
      )[index % 9]
      const prefix = kind === 'summary' ? 'Brief' : kind === 'checklist' ? 'Next steps' : 'Keywords'
      const [title, agent, status] = examples[index] ?? [
        prefix + ' for ' + topic,
        kind,
        [12, 25, 29, 46, 57].includes(index) ? 'failed' : 'completed',
      ]
      const done = status === 'completed' || status === 'failed'
      const startedAt = done ? Math.min(now - 1, createdAt + 100) : null
      const finishedAt = done ? Math.min(now, createdAt + 1400 + index * 67) : null
      const input =
        sources[index] ??
        'The team reviewed the ' +
          topic +
          '. Confirm the scope with design. Test the ' +
          topic +
          ' on mobile. Publish the notes before Friday.'
      const result =
        outputs[index] ??
        (agent === 'summary'
          ? input.split('. ').slice(0, 2).join('. ') + '.'
          : agent === 'keywords'
            ? topic + ', design, mobile, Friday'
            : '- [ ] Confirm the scope with design.\n- [ ] Test the ' +
              topic +
              ' on mobile.\n- [ ] Publish the notes before Friday.')
      rows.push({
        id: 'sample-' + index,
        title,
        input,
        agent,
        engine: 'local',
        approval: status === 'pending',
        scheduledAt: status === 'scheduled' ? now + 86400000 : null,
        createdAt,
        status,
        startedAt,
        finishedAt,
        attempt: 1,
        error: status === 'failed' ? 'Example interruption. Retry to run this task locally.' : '',
        output: status === 'completed' ? result : '',
        logs: [
          { at: createdAt, message: 'Sample task' },
          ...(done
            ? [
                { at: startedAt!, message: 'Local processing started' },
                { at: finishedAt!, message: status === 'failed' ? 'Example interruption' : 'Result saved' },
              ]
            : []),
        ],
      })
    }
  })
  return rows
}
export function untouched(t: Task) {
  return (
    t.id.startsWith('sample-') &&
    t.attempt === 1 &&
    (t.logs.length === 1 ||
      t.logs[2]?.message === 'Example interruption' ||
      t.logs[2]?.message === 'Result saved') &&
    t.logs[0]?.message === 'Sample task'
  )
}
