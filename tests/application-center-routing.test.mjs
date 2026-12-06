import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('My Hats no longer owns application review UI', async () => {
  const source = await read('src/components/MyHats.jsx')
  assert.doesNotMatch(source, /ApplicantsPanel/)
  assert.doesNotMatch(source, /getHatApplicants/)
  assert.doesNotMatch(source, />\s*Applicants\s*</)
  assert.doesNotMatch(source, /respondToApplication/)
})

test('My Deals owns unified applications and bookings in one inbox', async () => {
  const source = await read('src/pages/MyDeals.jsx')
  assert.match(source, /Deal status filters/)
  assert.match(source, /\['all', 'All'\]/)
  assert.match(source, /\['booking', 'Booking'\]/)
  assert.match(source, /\['application', 'Application'\]/)
  assert.match(source, /\['negotiating', 'Negotiating'\]/)
  assert.match(source, /\['sealed', 'Sealed'\]/)
  assert.match(source, /\['unread', 'Unread'\]/)
  assert.match(source, /\['cancelled', 'Cancelled'\]/)
  assert.match(source, /respondToApplication\(item\.hat_id, item\.application_id, status\)/)
  assert.match(source, /respondToBooking\(item\.id, status\)/)
})

test('API exposes a unified deals projection from applications and escrows', async () => {
  const [server, route, client] = await Promise.all([
    read('api/_lib/myDeals.js'),
    read('api/escrows/index.js'),
    read('src/lib/api.js'),
  ])
  assert.match(server, /FROM applications a/)
  assert.match(server, /FROM escrows e/)
  assert.match(server, /getMyDealsPage/)
  assert.match(server, /getMyDealsCount/)
  assert.match(route, /getMyDealsPage\(session\.sub/)
  assert.match(client, /getMyDealsPage/)
  assert.match(client, /getMyDealsCount:/)
})

test('active booking management lives on the deal detail page while index stays compact', async () => {
  const index = await read('src/pages/MyDeals.jsx')
  const detail = await read('src/pages/DealDetails.jsx')
  const funding = await read('src/components/EscrowFundingCard.jsx')
  assert.doesNotMatch(index, /\/messages\?escrow=/)
  assert.match(index, /\/deals\/\$\{item\.id\}/)
  assert.doesNotMatch(index, /EscrowFundingCard/)
  assert.doesNotMatch(index, /DealQrCheckpoint/)
  assert.doesNotMatch(index, /BookingProgress/)
  assert.match(detail, /fundEscrowWithWallet/)
  assert.match(detail, /\/negotiations\?escrow=/)
  assert.match(detail, /\/messages\?escrow=/)
  assert.match(detail, /Open deal chat/)
  assert.match(detail, /EscrowFundingCard/)
  assert.match(detail, /DealQrCheckpoint/)
  assert.match(detail, /BookingProgress/)
  assert.match(funding, /Fund escrow/)
  assert.match(funding, /Top up/)
  assert.doesNotMatch(detail, /payForBooking/)
  assert.doesNotMatch(detail, /Pay with card/)
})
