/** Copy for Sales channels › Inbox home and its settings, laid out like Shopify Inbox (1 Dec 2026). */
export const inboxHomeContent = {
  section: 'Inbox',
  more: 'More actions',
  unread: (n: number) => (n === 1 ? '1 unread message' : `${n} unread messages`),
  menu: {
    settings: 'Settings',
    quickReplies: 'Quick replies',
    knowledge: 'Knowledge base',
    preview: 'Preview store',
  },
  banner: {
    title: 'Collect customer emails without sign-in',
    body: 'Let customers share their name and email to start a chat instead of signing into an account',
    action: 'Collect customer details',
  },
  todos: {
    title: 'To-dos',
    train: { title: 'Train your AI agent on your brand voice', action: 'Train agent' },
    hours: { title: 'Add your staff’s available hours', action: 'Add hours' },
    replies: { title: 'Save your first quick replies', action: 'Add quick replies' },
    done: 'All done. Your inbox is set up.',
  },
  agent: {
    title: 'Agent',
    edit: 'Edit',
    training: 'Training',
    trainingMenu: {
      knowledge: 'Knowledge base',
      answers: 'Questions & answers',
    },
    assign: 'Assign agent to conversations',
    toggle: 'Agent on',
    modes: {
      all: 'All conversations',
      away: 'Only when your staff is unavailable',
    },
    notice:
      'AI responses aren’t always accurate. Check what the agent may say in its knowledge base and brand voice.',
    saved: 'Agent updated',
    failed: 'Could not update the agent. Please try again.',
  },
  staff: {
    title: 'Staff',
    hours: 'Staff hours',
    availableNow: 'Available now',
    away: 'Away now',
    alwaysOn: 'Always online',
    contact: 'Collect customer details',
    signInRequired: 'Sign-in required',
    contactOff: 'Off',
    contactOn: 'Name and email',
    replies: 'Quick replies',
  },
  status: {
    active: 'Active',
    preview: 'Preview store',
  },
  settings: {
    title: 'Settings',
    groups: {
      inbox: { title: 'Inbox settings', body: 'Personalize your Inbox experience' },
      chat: {
        title: 'Customer chat settings',
        body: 'How the chat looks and behaves on your online store',
      },
    },
    rows: {
      quickReplies: {
        title: 'Quick replies',
        body: 'Create pre-written messages for you and your staff to reply faster',
      },
      chat: {
        title: 'Message preferences',
        body: 'Customize the greeting shoppers see and the sound for new replies',
      },
      ai: {
        title: 'Agent',
        body: 'Turn the agent on and choose which conversations it answers',
      },
      contact: {
        title: 'Collect customer details',
        body: 'Choose what information customers must share before chatting with staff',
      },
      appearance: { title: 'Chat appearance', body: 'Customize your online store chat widget' },
      hours: {
        title: 'Available hours',
        body: 'Specify the first reply customers automatically get, based on your availability',
      },
      answers: { title: 'Instant answers', body: 'Provide automated answers to common questions' },
      privacy: { title: 'Privacy', body: 'Choose how long conversations are kept' },
      blocked: { title: 'Blocked senders', body: 'People who can no longer message your store' },
    },
  },
  metrics: {
    title: 'Metrics',
    period: 'Period',
    periods: {
      '1': 'Today',
      '7': 'Last 7 days',
      '30': 'Last 30 days',
      '90': 'Last 90 days',
      '365': 'Last year',
    },
    conversations: 'Conversations',
    messages: 'Messages',
    firstReply: 'Median first reply',
    answered: 'Answered by your team',
    minutes: (n: number) => (n < 60 ? `${n} min` : `${Math.round(n / 60)} h`),
    none: '—',
  },
} as const
