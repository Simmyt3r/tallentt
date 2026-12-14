import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')

test('Inbox conversation filters have no enclosing borders and retain flat active tabs',()=>{
  const inbox=read('src/pages/Inbox.jsx')
  const css=read('src/styles/index.css')
  assert.match(inbox,/className="ct-filter-tabs mx-4 shrink-0 flex-nowrap gap-3 border-b-0 py-2"/)
  assert.match(inbox,/aria-label="Filter conversations"/)
  assert.match(inbox,/aria-pressed=\{filter === key\}/)
  assert.match(inbox,/className="ct-filter-tab text-\[11px\]"/)
  assert.match(css,/\.ct-filter-tab:is\(\[aria-pressed="true"\], \[aria-selected="true"\], \[aria-current="page"\]\)/)
})

test('Opening a chat hides all filters, avoids attaching chat title to filter tabs, and locks page scroll',()=>{
  const inbox=read('src/pages/Inbox.jsx')
  const layout=read('src/components/Layout.jsx')
  assert.doesNotMatch(inbox,/Chats with this subscriber/)
  assert.doesNotMatch(inbox,/chatLabel\(/)
  assert.match(inbox,/active \? 'hidden' : 'flex'/)
  assert.match(inbox,/active \? 'grid-cols-1' : 'md:grid-cols-\[340px_minmax\(0,1fr\)\]'/)
  assert.match(layout,/h-\[100dvh\] overflow-hidden flex flex-col/)
})

test('Audio call, video call, and block controls appear unconditionally on Bento, Associates, and Employment chats',()=>{
  for(const path of ['src/pages/Messages.jsx','src/pages/CommunityChats.jsx','src/pages/Employment.jsx']){
    const source=read(path)
    assert.match(source,/<DealCallControls/)
    assert.match(source,/enabled=\{true\}/)
    assert.doesNotMatch(source,/aria-label="Back to conversations"[^>]*md:hidden/)
  }
})
