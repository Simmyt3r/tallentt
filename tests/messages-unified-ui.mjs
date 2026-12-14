import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {fileURLToPath} from 'node:url'
import {mkdir} from 'node:fs/promises'
import {optOutPageToursForFixture} from './page-tour-fixture.mjs'

const root=fileURLToPath(new URL('..',import.meta.url))
const port=5199
const mine='11111111-1111-4111-8111-111111111111'
const peer='22222222-2222-4222-8222-222222222222'
const associate='33333333-3333-4333-8333-333333333333'
const deal='44444444-4444-4444-8444-444444444444'
const employment='55555555-5555-4555-8555-555555555555'
const user={id:mine,username:'studio',fullName:'Studio User',role:'dual'}
const moment='2026-10-30T12:00:00Z'
let server,browser
try{
  await mkdir('test-results',{recursive:true})
  server=await preview({root,preview:{host:'127.0.0.1',port,strictPort:true}})
  browser=await chromium.launch({headless:true,
    executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
  for(const width of [390,1280]){
    const context=await browser.newContext({viewport:{width,height:850},serviceWorkers:'block'})
    await optOutPageToursForFixture(context)
    await context.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{configurable:true,
        value:{writeText:async text=>{window.__copied=text}}})
    })
    const page=await context.newPage()
    const browserErrors=[]
    const sent=[]
    page.on('pageerror',e=>browserErrors.push(e.message))
    page.setDefaultTimeout(15000)
    const normal={peer_id:peer,peer_username:'alex',peer_name:'Alex User',peer_avatar:null,
      last_message:'Message with Alex',unread_count:1,last_at:moment}
    const extraMessages=Array.from({length:24},(_,i)=>({
      id:`99999999-9999-4999-8999-${String(i).padStart(12,'0')}`,
      sender_id:i%2?mine:peer,
      body:`Scroll check message #${i+1} for locking outer viewport while scrolling history.`,
      created_at:moment,read_at:moment,
    }))
    let messages=[
      {id:'66666666-6666-4666-8666-666666666666',sender_id:peer,body:'Can you review my design?',
        created_at:moment,read_at:null},
      {id:'77777777-7777-4777-8777-777777777777',sender_id:mine,body:'Sure, send it.',
        created_at:moment,read_at:moment},
      ...extraMessages,
    ]
    await page.route('**/api/**',route=>{
      const url=new URL(route.request().url())
      const respond=(payload,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(payload)})
      if(url.pathname==='/api/auth')return respond({user})
      if(url.pathname==='/api/escrows'){
        if(route.request().method()==='POST'){
          const body=route.request().postDataJSON()
          sent.push(body)
          if(body.action==='community_send'){
            messages=[...messages,{id:'88888888-8888-4888-8888-888888888888',
              sender_id:mine,body:body.text,created_at:moment,read_at:null,
              reply_body:body.reply_to_id?'Can you review my design?':null}]
          }
          return respond({ok:true})
        }
        if(url.searchParams.has('community_thread'))
          return respond({thread:{id:associate,status:'accepted',initiator_id:mine,recipient_id:peer,
            peer_id:peer,peer_name:'Alex User',peer_username:'alex'},messages})
        if(url.searchParams.has('community'))return respond({threads:[{
          ...normal,id:associate,status:'accepted',initiator_id:mine,recipient_id:peer,
          last_at:'2026-10-30T12:00:10Z',
        }]})
        if(url.searchParams.has('employment_id'))return respond({
          agreement:{id:employment,employer_id:mine,talent_id:peer,peer_id:peer,status:'active',version:1,
            employer_name:'Studio User',talent_name:'Alex User',terms:{role:'Designer',salary:70000,start_on:'2026-01-01',due_day:28}},
          messages:[],periods:[],events:[],today:'2026-10-31',trackingPrices:null,
        })
        if(url.searchParams.has('employment'))return respond({available:true,threads:[{
          ...normal,id:employment,hat_title:'Designer',last_message:'Salary confirmed',last_at:'2026-10-30T11:59:00Z',
        }]})
        if(url.searchParams.has('messages'))return respond({
          thread:{id:deal,hat_id:'hat-1',hat_title:'Logo design',peer:{id:peer,full_name:'Alex User',username:'alex'},
            status:'not_funded',work_status:'not_started',contacts_unlocked:false,amount:1000,currency:'NGN'},
          messages:[{id:'m1',kind:'message',sender_id:peer,body:'When can you start?',created_at:moment}],
          nextCursor:null,
        })
        if(url.searchParams.has('conversations'))return respond({conversations:[{
          ...normal,id:deal,hat_title:'Logo design',peer_full_name:'Alex User',
          last_message:'When can you start?',created_at:moment,last_at:'2026-10-30T11:58:00Z',
        }],nextCursor:null})
        return respond({})
      }
      return respond({hats:[],notifications:[],items:[],count:0,threads:[]})
    })
    await page.goto('http://127.0.0.1:'+port+'/inbox')
    const aside=page.getByRole('complementary',{name:'Conversations'})
    const heading=aside.getByRole('heading',{name:'Chats'})
    const searchInput=aside.getByRole('textbox',{name:'Search messages and people'})
    await searchInput.waitFor()
    const [headingBounds,searchBounds]=await Promise.all([heading.boundingBox(),searchInput.boundingBox()])
    assert.ok(headingBounds && searchBounds &&
      Math.abs((headingBounds.y+headingBounds.height/2)-(searchBounds.y+searchBounds.height/2))<5,
      'Chats title and search must stay vertically aligned at '+width+'px')
    assert.ok(searchBounds.x>=headingBounds.x+headingBounds.width,
      'Search must sit beside Chats, never below it, at '+width+'px')

    // Outer viewport must stay locked on Inbox list view
    const listViewportLock=await page.evaluate(()=>({
      docScroll:document.documentElement.scrollHeight,
      winHeight:window.innerHeight,
      overflowX:document.documentElement.scrollWidth>window.innerWidth,
    }))
    assert.ok(listViewportLock.docScroll<=listViewportLock.winHeight,
      `Outer page must not scroll on Inbox list at ${width}px: ${JSON.stringify(listViewportLock)}`)
    assert.equal(listViewportLock.overflowX,false,'No horizontal overflow on Inbox list at '+width+'px')

    await aside.getByRole('button',{name:/Alex User/}).waitFor()
    await searchInput.fill('No matching person')
    await aside.getByText('No matching conversations.').waitFor()
    await searchInput.fill('')
    await aside.getByRole('button',{name:/Alex User/}).waitFor()
    assert.equal(await aside.getByRole('button',{name:/Alex User/}).count(),1,
      'Alex should appear once even with three chat types')
    await aside.getByText('3 chats').waitFor()

    // Check every filter tab loads a chat that hides all filters, has NO attached chat-title filter strip,
    // and exposes Audio call, Video call, and Block unconditionally.
    for(const filterName of ['All','Unread','Bento','Associates','Employment']){
      await aside.getByRole('button',{name:filterName,exact:true}).click()
      await aside.getByRole('button',{name:/Alex User/}).click()
      assert.match(new URL(page.url()).search,/(employment|thread|escrow)=/)
      assert.equal(await aside.isVisible(),false,
        `Opening chat under "${filterName}" filter must hide conversation list & all filters at ${width}px`)
      assert.equal(await page.getByRole('navigation',{name:'Chats with this subscriber'}).count(),0,
        'Do not attach chat title filter tabs when chat is opened')
      await page.getByRole('button',{name:'Audio call',exact:true}).waitFor()
      await page.getByRole('button',{name:'Video call',exact:true}).waitFor()
      await page.getByRole('button',{name:'Block',exact:true}).waitFor()

      const chatViewportLock=await page.evaluate(()=>({
        docScroll:document.documentElement.scrollHeight,
        winHeight:window.innerHeight,
        overflowX:document.documentElement.scrollWidth>window.innerWidth,
      }))
      assert.ok(chatViewportLock.docScroll<=chatViewportLock.winHeight,
        `Outer page must stay locked on open "${filterName}" chat at ${width}px: ${JSON.stringify(chatViewportLock)}`)
      assert.equal(chatViewportLock.overflowX,false)

      await page.getByRole('button',{name:'Back to conversations',exact:true}).click()
      await aside.waitFor({state:'visible'})
    }

    // Open Associate chat (via Associates filter) and verify internal message scrolling + actions
    await aside.getByRole('button',{name:'Associates',exact:true}).click()
    await aside.getByRole('button',{name:/Alex User/}).click()
    await page.screenshot({path:'test-results/messages-isolated-'+width+'.png',animations:'disabled'})
    const history=page.getByRole('region',{name:'Message history'})
    await history.evaluate(el=>{el.scrollTop=0})
    await history.getByText('Can you review my design?').waitFor()
    const historyScrollable=await history.evaluate(el=>el.scrollHeight>el.clientHeight)
    assert.equal(historyScrollable,true,'Message history must scroll internally while outer page stays locked')

    const inbound=history.getByRole('article').first()
    assert.equal(await inbound.getByRole('button',{name:'Copy message'}).count(),0,
      'ordinary messages should not show action buttons until a gesture')
    const bubble=inbound.locator('[tabindex="0"]')
    const rect=await bubble.boundingBox()
    await page.mouse.move(rect.x+Math.min(rect.width/2,80),rect.y+Math.min(rect.height/2,15))
    await page.mouse.down()
    await page.waitForTimeout(650)
    await page.mouse.up()
    await inbound.getByRole('menu',{name:'Message actions'}).waitFor()
    await inbound.getByRole('menuitem',{name:'Copy message'}).click()
    assert.equal(await page.evaluate(()=>window.__copied),'Can you review my design?')
    await bubble.click({button:'right'})
    await inbound.getByRole('menuitem',{name:'Translate message'}).click()
    const translation=page.getByRole('dialog',{name:'Translate this message'})
    await translation.waitFor()
    await translation.getByRole('combobox').selectOption('ha')
    const translationLink=translation.getByRole('link',{name:'Open translation'})
    const translationUrl=new URL(await translationLink.getAttribute('href'))
    assert.equal(translationUrl.hostname,'translate.google.com')
    assert.equal(translationUrl.searchParams.get('text'),'Can you review my design?')
    assert.equal(translationUrl.searchParams.get('tl'),'ha')
    let promptSeen=false
    page.once('dialog',async dialog=>{
      assert.match(dialog.message(),/outside ChombuTar/)
      promptSeen=true
      await dialog.dismiss()
    })
    await translationLink.click()
    assert.equal(promptSeen,true)
    await translation.getByRole('button',{name:'Close translation'}).click()
    await bubble.click({button:'right'})
    await inbound.getByRole('menuitem',{name:'Reply to Can you review my design?'}).click()
    await page.getByRole('button',{name:'Cancel reply'}).waitFor()
    assert.equal(await page.getByText('Replying to').count(),0)
    const own=history.getByRole('article').nth(1)
    await own.getByLabel('Read receipt: seen').waitFor()
    await bubble.click({button:'right'})
    await inbound.getByRole('menuitem',{name:'Forward message'}).click()
    const forward=page.getByRole('dialog',{name:'Forward message'})
    await forward.getByRole('radio').check()
    await forward.getByRole('button',{name:'Forward to selected chat'}).click()
    await forward.waitFor({state:'detached'})
    assert.ok(sent.some(x=>x.action==='community_send'&&x.text.includes('↪ Forwarded message')))
    await page.screenshot({path:'test-results/messages-actions-'+width+'.png',animations:'disabled'})
    assert.deepEqual(browserErrors,[])
    await context.close()
  }
  console.log('Inbox viewport lock, isolated chat view, universal audio/video/block controls, actions and translation passed.')
}finally{
  await browser?.close()
  if(server)await new Promise(resolve=>server.httpServer.close(resolve))
}
