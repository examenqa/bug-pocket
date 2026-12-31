const projects = {
  Sprigcart: ['Checkout', 'Products', 'Cart'],
  Daybeam: ['Calendar', 'Reminders', 'Settings'],
  Peakpad: ['Editor', 'Files', 'Search']
}
const states = ['Backlog', 'To do', 'In progress', 'Done', 'Canceled']
const changes = {
  title: 'Events overlap in week view',
  steps: '1. Open the calendar in week view.\n2. Schedule two events that start at 10 AM.',
  expected: 'The events appear side by side, with both titles visible.',
  actual: 'One event covers part of the other, hiding its title.'
}
const comparison = 'DAY-42'

const technicalLabels = {
  windowsVersion: 'Windows version',
  appVersion: 'App and version',
  windowTitle: 'Window title',
  screenSize: 'Screen size',
  scaling: 'Scaling'
}

function issue(id, title, project, status, severity, updated, module, fields = {}) {
  return {
    id, title, project, status, severity, updated, module, created: updated.includes('days') ? 'Last week' : 'Yesterday',
    tags: '', summary: '', note: '', shots: [], comments: [], history: [], shared: false,
    technical: fields.fresh ? {} : {
      windowsVersion: 'Windows 11 · 24H2',
      appVersion: 'Cloudleaf Browser 8.4',
      windowTitle: module + ' – ' + project,
      screenSize: '1920 × 1080',
      scaling: '125%'
    },
    capture: 'Draft', type: 'Bug', environment: 'Test', device: 'Laptop',
    browser: 'Cloudleaf', role: 'Member', ...fields
  }
}

const samples = [
  issue('SPR-128', 'Discount code leaves the total unchanged', 'Sprigcart', 'Backlog', 'High', '8 min ago', 'Checkout', {
    summary: 'Confirmed on desktop and mobile. Shoppers still pay full price with a valid code.',
    note: 'Checkout accepts the code and shows a $12 discount, but the order total stays at $60.',
    tags: 'promo, cart', capture: 'Reported', ticket: 'Linear · SHOP-86',
    shots: [['checkout', 'Order total still shows $60 after a $12 discount']],
    steps: '1. Add a fern and a rubber plant to the cart.\n2. Go to checkout and apply LEAF20.\n3. Check the total before paying.',
    expected: 'The total drops from $60 to $48.',
    actual: 'The total stays at $60, even after refreshing the page.',
    comments: [['Mae', '14 min ago', 'I can reproduce this with free shipping.'], ['You', '8 min ago', 'Same result on a phone. I linked the checkout ticket.']],
    ai: {
      app: 'ChatGPT', time: '12 min ago',
      before: {title: 'Coupon accepted but price is the same', steps: 'Use LEAF20 at checkout.', expected: '', actual: 'Still $60.'}
    },
    history: ['You linked SHOP-86', 'ChatGPT wrote the title, steps and results · 12 min ago', 'Mae added a screenshot']
  }),
  issue(comparison, '', 'Daybeam', 'Backlog', 'Medium', '26 min ago', 'Calendar', {
    note: 'Two events cover each other in week view',
    shots: [['calendar', 'Two Monday events overlap at 10 AM']],
    tags: 'layout', summary: 'Captured on desktop. Still needs a check on mobile.'
  }),
  issue('PK-97', 'Search skips words with accents', 'Peakpad', 'Backlog', '', '1 hr ago', 'Search', {
    note: 'Searching for “café” misses a note with that exact title.', tags: 'search'
  }),
  issue('DAY-41', 'Reminders arrive twice after a time zone change', 'Daybeam', 'To do', 'Medium', '2 hr ago', 'Reminders', {
    note: 'After a trip, I got both the old reminder and the new one.', tags: 'alerts',
    shots: [['reminders', 'Two reminders for one meeting']], starred: true
  }),
  issue('SPR-127', 'Cart empties when a guest signs in', 'Sprigcart', 'To do', 'Critical', '3 hr ago', 'Cart', {
    note: 'The cart badge drops to zero after sign-in. Signing out brings the items back.',
    tags: 'guest, checkout', role: 'Guest', capture: 'Reported', ticket: 'Jira · STORE-32',
    shots: [['cart', 'Guest cart'], ['login', 'Sign-in prompt'], ['empty', 'Empty cart after sign-in'], ['account', 'Signed-in shopper'], ['restored', 'Guest cart restored']],
    steps: '1. Add a plant as a guest.\n2. Sign in.\n3. Open the cart.',
    expected: 'The plant stays in the cart.', actual: 'The cart is empty.'
  }),
  issue('PK-96', 'Long file names push the download button outside the window when the folder panel is open on a small laptop', 'Peakpad', 'To do', 'Low', '5 hr ago', 'Files', {
    note: 'At 1024 pixels wide, I have to close the folder panel to download a file.',
    shots: [['files', 'Download button cut off at the right edge']]
  }),
  issue('PK-94', 'Undo removes an entire paragraph', 'Peakpad', 'In progress', 'High', '40 min ago', 'Editor', {
    starred: true, capture: 'Reported', ticket: 'Linear · PAD-51', tags: 'typing, undo',
    summary: 'We traced this to pasted text. A fix is ready to test with longer notes.',
    note: 'After pasting a list into an existing paragraph, pressing Undo removes the paragraph as well as the list. The missing text only comes back when I reopen the last saved version.\n\nThis happens most often when the note starts with a heading. Pasting plain text into an empty note works as usual.',
    steps: '1. Create a note with a heading and two paragraphs.\n2. Put the cursor at the end of the second paragraph.\n3. Paste a numbered list from another note.\n4. Press Ctrl+Z once, before the next automatic save.\n5. Compare the note with its last saved version.',
    expected: 'Only the pasted list disappears. The cursor returns to the end of the second paragraph.',
    actual: 'The list and the entire second paragraph disappear. Redo puts the list back without the paragraph.',
    shots: [['editor', 'Note before undo'], ['undo', 'Missing paragraph after undo']],
    comments: [
      ['You','Yesterday','I lost the second paragraph twice today.'],
      ['Mae','Yesterday','Does this also happen if you type the list?'],
      ['You','Yesterday','Only when I paste it. Plain text seems safe.'],
      ['Finn','Yesterday','I can reproduce this with a checklist too.'],
      ['Mae','5 hr ago','The editor treats the pasted list and the last paragraph as one change.'],
      ['Finn','3 hr ago','I split the two changes. Please try again in the test build.'],
      ['You','1 hr ago','Short lists look good now.'],
      ['Mae','40 min ago','I’ll try a longer note and check Redo as well.']
    ]
  }),
  issue('SPR-124', 'Product photos stretch on tablets', 'Sprigcart', 'In progress', 'Low', 'Yesterday', 'Products', {
    device: 'Tablet', note: 'Plant photos stretch when I turn the tablet sideways.', shots: [['product', 'Stretched plant photo']]
  }),
  issue('DAY-39', 'Week starts on Sunday after restart', 'Daybeam', 'Done', 'Low', 'Yesterday', 'Settings', {note: 'My Monday setting was lost when I closed the app.'}),
  issue('PK-89', 'Empty folders disappear after rename', 'Peakpad', 'Done', 'Medium', '2 days ago', 'Files', {note: 'Renaming an empty folder hid it until refresh.'}),
  issue('SPR-119', 'Free shipping label shown twice', 'Sprigcart', 'Canceled', 'Low', '3 days ago', 'Cart', {note: 'Already covered by the cart redesign.'}),
  issue('DAY-37', 'Past events look faded', 'Daybeam', 'Canceled', '', '4 days ago', 'Calendar', {note: 'This is the intended color for past events.'})
]
