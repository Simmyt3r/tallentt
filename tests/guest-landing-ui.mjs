import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {optOutPageToursForFixture} from './page-tour-fixture.mjs'

const root=fileURLToPath(new URL('..',import.meta.url)),port=5202
const vite=await createServer({root,server:{host:'127.0.0.1',port,strictPort:true}})
const talentId='11111111-1111-4111-8111-111111111111'
const hatId='22222222-2222-4222-8222-222222222222'
const vibeId='33333333-3333-4333-8333-333333333333'
const viewer={id:'44444444-4444-4444-8444-444444444444',fullName:'Ziva',username:'ziva_viewer',role:'client',isAdmin:false}
const profile={user:{id:talentId,username:'amaka_guest',fullName:'Amaka',role:'talent',
    headline:'Tailor',bio:'Fine hats made by hand.',skills:['Sewing']},
  orbit:{score:8.5},portfolio:[],gallery:[],hats:{talent:[],client:[]},
  reputation:null,performance:null}
const hat={id:hatId,user_id:talentId,username:'amaka_guest',owner_full_name:'Amaka',hat_title:'Fine Hat',
  hat_name:'Fine Hat',category:'Tailoring',role:'talent',price_type:'fixed',rate:25000,
  currency:'NGN',lga:'Abuja',availability:true,motto:'Fine hat making',
  orbit_score:8.5,discovery_count:12,keepup_count:9,
  media:[{url:'/logo.png',type:'image',caption:'Fine Hat'}]}
const vibe={id:vibeId,user_id:talentId,username:'amaka_guest',owner_full_name:'Amaka',
  body:'New fine hat finished today.',media:[{url:'/logo.png',type:'image'},{url:'/fixture-vibe.mp4',type:'video'}],created_at:'2026-11-07T11:00:00Z',likes:2,comments:1}
let browser
try {
  await vite.listen()
  browser=await chromium.launch({headless:true,
    executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
  for(const width of [390,1280]){
    const context=await browser.newContext({viewport:{width,height:860}})
    await optOutPageToursForFixture(context)
    const page=await context.newPage();page.setDefaultTimeout(16000)
    const errors=[],mutationActions=[]
    let signedIn=false,following=false
    page.on('pageerror',error=>errors.push(error.message))
    await page.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),action=url.searchParams.get('action')
      const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})
      if(url.pathname==='/api/auth'){
        if(action==='me')return signedIn?send({user:viewer}):send({error:'Not signed in'},401)
        if(action==='username-check')return send({status:'available'})
        if(action==='work_pass')return send({user:{username:'amaka_guest',name:'Amaka'},
          orbit:8.5,roleOrbit:{talent:{score:8.5}},tier:'Bronze',
          completedJobs:0,successfulHires:0})
        if(req.method()==='POST'){
          const body=req.postDataJSON();mutationActions.push(body.action)
          if(body.action==='register'||body.action==='login'){signedIn=true;return send({user:viewer},body.action==='register'?201:200)}
          return send({error:'Not allowed'},401)
        }
        return send({unreadCount:0})
      }
      if(url.pathname==='/api/showroom'&&action==='guest_discovery'){
        const mode=url.searchParams.get('mode')||'showroom'
        return mode==='vibes'?send({mode,posts:[vibe],nextPage:null}):send({mode,hats:[hat],nextPage:null})
      }
      if(url.pathname==='/api/users/amaka_guest')return send(profile)
      if(url.pathname==='/api/escrows'){
        if(url.searchParams.has('associates'))return send({user_id:talentId,following,associates:[],incoming:[],subscribers:following?1:0})
        if(req.method()==='POST'){
          const data=req.postDataJSON();mutationActions.push(data.action)
          if(data.action==='associate_follow'){following=true;return send({following:true})}
        }
        return send({conversations:[],items:[],pendingCount:0})
      }
      if(url.pathname==='/api/hats/'+hatId)return send({hat})
      return send({hats:[],categories:[],count:0,posts:[],items:[],score:8.5})
    })
    await page.goto('http://127.0.0.1:'+port+'/')
    const bodyText=await page.locator('body').innerText()
    assert.ok(!bodyText.includes('Across Nigeria · Talent & Escrow Marketplace'),'legacy eyebrow must be removed')
    assert.ok(!bodyText.includes('What is Chombotar'),'legacy headline must be removed')
    assert.ok(!bodyText.includes('Built for real work'),'legacy section eyebrow must be removed')
    assert.ok(!bodyText.includes('Discovery, escrow protection, and portable proof in one place'),'legacy section title must be removed')
    assert.equal(await page.locator('.ct-guest-stage').count(),0,'landing animation stage must be removed')
    await page.getByText(/Welcome to Chombutar - a platform where talents meet opportunities/).waitFor()
    await page.getByText(/secured by milestone-based escrow protection and Verified Niche Pass/).waitFor()

    // Sign up opens in-page popup strictly below the top bar
    await page.getByRole('button',{name:'Sign up',exact:true}).first().click()
    const signupDialog=page.getByRole('dialog',{name:'Sign up to ChombuTar'})
    await signupDialog.getByRole('heading',{name:'Create your spotlight'}).waitFor()
    const headerBox=await page.locator('header').boundingBox()
    const overlayBox=await signupDialog.boundingBox()
    assert.ok(headerBox && overlayBox && overlayBox.y >= headerBox.height - 1,'auth overlay must stay below sticky top bar')
    await signupDialog.getByRole('button',{name:'Close authentication dialog'}).click()

    // Sign in opens in-page popup on Login tab and closes on Escape
    await page.getByRole('button',{name:'Sign in',exact:true}).first().click()
    const signinDialog=page.getByRole('dialog',{name:'Sign in to ChombuTar'})
    await signinDialog.getByRole('heading',{name:'Welcome back'}).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await signinDialog.count(),0,'Escape closes auth popup')

    // Learn more reveals selected features section
    await page.getByRole('button',{name:'Learn more'}).first().click()
    await page.getByRole('heading',{name:'01. Showroom'}).waitFor()
    await page.getByRole('heading',{name:'02. Bentofield'}).waitFor()
    await page.getByRole('heading',{name:'03. Hits & Vibes'}).waitFor()
    await page.getByRole('heading',{name:'04. Milestone Escrow'}).waitFor()
    await page.getByRole('heading',{name:'05. Verified Niche Pass'}).waitFor()

    // Explore as a guest navigates to Showroom
    await page.getByRole('link',{name:/Explore as a guest/}).first().click()
    await page.getByRole('heading',{name:'Showroom',exact:true}).waitFor()
    assert.equal(mutationActions.length,0,'guest landing and Showroom cannot mutate state')
    await page.getByRole('button',{name:/\+ KeepUp/}).first().click()
    const gate=page.getByRole('dialog')
    await gate.getByRole('heading',{name:'KeepUp Amaka'}).waitFor()
    assert.equal(mutationActions.length,0,'opening guest action gate never follows')
    await gate.getByRole('link',{name:'Sign Up — Free'}).click()
    await page.getByRole('heading',{name:'Create your spotlight'}).waitFor()
    await page.getByLabel('Full name').fill('Ziva')
    await page.getByLabel('Username',{exact:true}).fill('ziva_viewer')
    await page.getByText('Available',{exact:true}).waitFor()
    await page.getByLabel('Email',{exact:true}).fill('ziva@example.test')
    await page.getByLabel('Password',{exact:true}).fill('hunter2026good')
    await page.locator('#confirm').fill('hunter2026good')
    await page.getByRole('checkbox').check()
    await page.getByRole('button',{name:/Create Account/}).click()
    await page.waitForURL('**/profile/amaka_guest?welcome=1&keepup=1')
    await page.getByText('✓ Keeping Up').waitFor()
    assert.equal(following,true,'KeepUp completes once after registration')
    assert.equal(mutationActions.filter(action=>action==='associate_follow').length,1)
    assert.equal(mutationActions.filter(action=>action==='register').length,1)
    assert.deepEqual(errors,[],'no browser runtime errors')
    await context.close()
  }
  console.log('Guest journey passed on mobile/desktop: landing stage, read-only Showroom, KeepUp gate, signup and one verified follow.')
} finally {await browser?.close();await vite.close()}
