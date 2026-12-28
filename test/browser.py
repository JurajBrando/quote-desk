import json,re,subprocess,sys,os,base64,urllib.request
from playwright.sync_api import sync_playwright
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)));O=os.environ.get('OUT','/tmp/qdout');os.makedirs(O,exist_ok=True);B='http://127.0.0.1:8099'
srv=subprocess.Popen(['node',R+'/test/serve.js','8099'],stdout=subprocess.PIPE,text=True);assert srv.stdout.readline().strip()=='ready'
get=lambda p:json.loads(urllib.request.urlopen(B+p).read()) if p!='x' else 0
fails=[]
def ok(c,m): print(('PASS ' if c else 'FAIL ')+m); c or fails.append(m)
key=lambda to,k:[re.search('#%s=([\\w-]+)'%k,m['text'])[1] for m in get('/test/mail') if m['to']==to and '#'+k+'=' in m['text']][-1]
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch();cx=b.new_context(viewport={'width':1240,'height':860},locale='sk-SK',accept_downloads=True);cx.grant_permissions(['clipboard-read','clipboard-write'],origin=B);pg=cx.new_page();errs=[]
    def watch(p):
        p.on('pageerror',lambda e:errs.append('ERR '+str(e)));p.on('console',lambda m:m.type=='error' and not re.search('status of (4\\d\\d|5\\d\\d)',m.text) and errs.append(m.text))
    watch(pg);T=lambda s:pg.inner_text(s)
    pg.goto(B+'/');pg.screenshot(path=O+'/home.png',full_page=True);pg.click('text=Vyskúšať zadarmo >> nth=0');pg.fill('#co','Stavby Orava s.r.o.');pg.fill('#em','jan@orava.sk');pg.fill('#pw','dlhe-bezpecne-heslo');pg.check('#ok');pg.click('form button');pg.wait_for_selector('text=Pozrite si e-mail')
    pg.goto(B+'/app#verify='+key('jan@orava.sk','verify'));pg.reload();pg.fill('#pw','dlhe-bezpecne-heslo');pg.click('form button');pg.wait_for_selector('text=Zatiaľ žiadne ponuky');ok(True,'signed up and confirmed')
    # settings + price list import from a Slovak Windows-1250 CSV
    pg.click('nav >> text=Nastavenia');pg.fill('#s-address','Hlavná 5, Dolný Kubín');pg.fill('#s-ico','12345678');pg.fill('#s-terms','Platba 50 % vopred. Termín 4 týždne.');pg.press('#s-terms','Tab');pg.wait_for_selector('#msg:has-text("Uložené")')
    S=json.loads(subprocess.check_output(['node','-e','console.log(JSON.stringify(require("%s/public/samples.js").SAMPLE_PRICES))'%R]));c=lambda v:'' if v is None else str(v).replace('.',',')
    open(O+'/cennik.csv','wb').write(('Cenník 2027;;;;;;\nKód;Názov;MJ;Nákupná cena;Odpad;Balenie po;Na sklade\n'+'\n'.join(';'.join([i['code'],i['name'],{'pcs':'ks','bag':'vrece','h':'hod'}.get(i['unit'],i['unit']),c(i['cost']),c(i['waste']),c(i['pack']),c(i['stock'])]) for i in S)).encode('cp1250','replace'))
    pg.click('nav >> text=Cenník');pg.set_input_files('#pfile',O+'/cennik.csv');pg.wait_for_selector('#imp');ok('Našlo sa %d'%len(S) in T('dialog'),'import preview');pg.click('#imp');pg.wait_for_selector('#msg:has-text("Uložených")');it=pg.evaluate("fetch('/api/items').then(r=>r.json())")['items'];ok([(i['code'],i['unit'],i['cost'],i['pack']) for i in it]==[(i['code'],i['unit'],i['cost'],i['pack']) for i in S],'price list round trip, decimal commas and accents');ok(it[0]['name'].startswith('Betón'),'accents');pg.screenshot(path=O+'/prices.png')
    # upload an A1 PDF
    s=b.new_page();s.set_content('<img src="data:image/jpeg;base64,%s" style="height:500mm"><p>Technická správa: ľščťž</p>'%base64.b64encode(open(R+'/public/sample-plan.jpg','rb').read()).decode());s.pdf(path=O+'/plan.pdf',width='841mm',height='594mm');s.close()
    pg.click('nav >> text=Ponuky');pg.click('text=Nová ponuka');pg.screenshot(path=O+'/new.png',full_page=True);pg.set_input_files('#file',O+'/plan.pdf');pg.wait_for_selector('#files .chip',timeout=30000);pg.click('#turn');pg.wait_for_timeout(400);pg.evaluate("for(let i=0;i<3;i++)document.querySelector('#turn').click()");pg.fill('#paste','Prosím bez strechy');pg.click('#read');pg.wait_for_selector('.slab',timeout=30000)
    calls=get('/test/calls');ok(calls[0]['images']==5,'whole page and 4 close-ups sent');ok('Technická správa: ľščťž' in calls[0]['text'] and 'bez strechy' in calls[0]['text'],'PDF text and notes sent');pg.wait_for_function("document.querySelector('#view img')?.naturalWidth>0");ok(pg.evaluate("document.querySelector('#view img').naturalWidth")>2000,'the drawing is kept with the quote')
    ok('Treba doriešiť: 2' in T('.slab'),'two open points');ok(pg.is_disabled('[data-do=issue]'),'cannot be sent yet');pg.screenshot(path=O+'/quote.png');pg.screenshot(path=O+'/quote-full.png',full_page=True)
    pg.click('#again');pg.wait_for_selector('#msg:has-text("inak 1 z 13")',timeout=20000);ok('Hrúbka múru' in T('.todo') or 'Wall thickness' in T('.todo'),'second reading marks the difference')
    while pg.locator('[data-okm]').count(): pg.locator('[data-okm]').first.click();pg.wait_for_timeout(80)
    pg.click('[data-okl]');pg.wait_for_selector('.slab:has-text("Pripravené")');ok('5 690,' in T('.slab b').replace('\xa0',' '),'total '+T('.slab b'))
    pg.fill('#q-title','Záhradný domček Kováč');pg.press('#q-title','Tab');pg.fill('#m-hgt','2,7');pg.press('#m-hgt','Tab');pg.wait_for_selector('#save:has-text("Uložené")');t1=T('.slab b');pg.reload();pg.wait_for_selector('.slab');ok(T('.slab b')==t1 and pg.input_value('#q-title')=='Záhradný domček Kováč','changes save by themselves');pg.fill('#m-hgt','abc');pg.press('#m-hgt','Tab');pg.wait_for_selector('#msg.bad');ok(T('.slab b')==t1,'bad number refused')
    # a second window with an old version
    p2=cx.new_page();watch(p2);p2.goto(pg.url);p2.wait_for_selector('.slab');pg.fill('#m-hgt','2,6');pg.press('#m-hgt','Tab');pg.wait_for_selector('#save:has-text("Uložené")');p2.fill('#q-disc' if p2.locator('#q-disc').count() else '#q-discount','10');p2.press('#q-discount','Tab');p2.wait_for_selector('#msg:has-text("zmenil niekto iný")');ok(True,'a colleague\'s change is not overwritten');p2.close()
    # a save that fails must never let an old price out
    pg.reload();pg.wait_for_selector('.slab');pg.route('**/api/quotes/*',lambda r:r.fulfill(status=500,content_type='application/json',body='{"error":"server"}') if r.request.method=='PUT' else r.continue_());pg.fill('#m-hgt','2,9');pg.press('#m-hgt','Tab');pg.wait_for_selector('#save:has-text("Neuložené")');pg.click('[data-do=issue]');pg.wait_for_timeout(600);ok(pg.locator('#lnk').count()==0 and 'Neuložené' in T('#save'),'not sent while a change is unsaved');pg.click('nav >> text=Cenník');pg.wait_for_timeout(400);ok('quote=' in pg.url,'an unsaved change is not left behind');pg.unroute('**/api/quotes/*');want=T('.slab b')
    pg.click('[data-do=preview]');pg.wait_for_selector('.paper');pg.click('[data-close]');pg.click('[data-do=issue]');pg.wait_for_selector('#lnk');link=pg.input_value('#lnk');ok(want in T('.paper .big'),'the customer gets the changed price '+want);pg.screenshot(path=O+'/finished.png',full_page=True)
    pg.click('#mail');msg=pg.input_value('#dta');ok(link in msg and '2026-001' in msg or '2027-001' in msg,'message with the link');pg.click('[data-close]')
    with pg.expect_download() as d: pg.click('#pdf')
    d.value.save_as(O+'/ponuka.pdf')
    with pg.expect_download() as d: pg.click('#xls')
    d.value.save_as(O+'/ponuka.xlsx')
    # customer on a phone
    c2=b.new_context(viewport={'width':390,'height':844},locale='sk-SK',color_scheme='dark');cu=c2.new_page();watch(cu);cu.goto(link);cu.wait_for_selector('.paper');ok(cu.evaluate('document.documentElement.scrollWidth')<=390,'customer page fits a phone');cu.screenshot(path=O+'/customer.png',full_page=True);cu.fill('#who','Peter Kováč');cu.fill('#note','<b>Začnite v marci</b>');cu.click('button.main');cu.wait_for_selector('.banner:has-text("prijatá")');ok(True,'customer accepted')
    pg.reload();pg.wait_for_selector('.tag:has-text("Prijatá")');ok('Peter Kováč' in T('#main') and '<b>Začnite' in T('#main'),'acceptance shown as plain text');ok(any('prijatá' in m['subject'] for m in get('/test/mail')),'owner told by e-mail')
    # failure, cancel, leaving mid-reading
    pg.goto(B+'/app#new');pg.wait_for_selector('#paste');urllib.request.urlopen(B+'/test/ai?status=400');pg.fill('#paste','40 ks OSB');pg.click('#read');pg.wait_for_selector('#msg.bad',timeout=20000);ok('nezapočítalo' in T('#msg'),'failure explained');ok(pg.input_value('#paste')=='40 ks OSB','text kept after failure');urllib.request.urlopen(B+'/test/ai?status=200&delay=6000');pg.click('#read');pg.wait_for_selector('#stop:visible');pg.click('#stop');pg.wait_for_selector('#msg:has-text("Zastavené")',timeout=20000);ok(True,'stop works');urllib.request.urlopen(B+'/test/ai?status=200&delay=1500');pg.click('#read');pg.wait_for_selector('#stop:visible');pg.click('nav >> text=Cenník');pg.wait_for_timeout(3500);ok('prices' in pg.url,'reading does not pull you back');pg.click('nav >> text=Ponuky');pg.wait_for_selector('.q >> nth=1');ok(pg.locator('.q').count()==2,'finished reading waits in the list');pg.screenshot(path=O+'/list.png')
    # examples, team, language, widths
    for i in range(3): pg.goto(B+'/app#new');pg.click(f'[data-e="{i}"]');pg.wait_for_selector('.slab');ok(pg.is_disabled('[data-do=issue]') and 'Príklad' in T('#result'),f'example {i} opens and cannot be sent')
    pg.goto(B+'/app#account');pg.fill('#ie','kolega@orava.sk');pg.click('#inv button');pg.wait_for_selector('#msg:has-text("odoslaná")');c3=b.new_context(viewport={'width':390,'height':844},locale='cs-CZ');k=c3.new_page();watch(k);k.goto(B+'/app#invite='+key('kolega@orava.sk','invite'));k.fill('#pw','kolegovo-dlhe-heslo');k.check('#ok');k.click('form button');k.wait_for_selector('.q');ok('Nabídky' in k.inner_text('h1'),'colleague joined, in Czech')
    first=k.get_attribute('.q >> nth=0','href')
    for u in ['#quotes','#new','#prices','#settings','#account',first]:
        k.goto(B+'/app'+u);k.wait_for_timeout(500);w=k.evaluate('document.documentElement.scrollWidth');ok(w<=390,f'{u[:9]} fits a phone ({w})')
    k.screenshot(path=O+'/phone.png',full_page=True)
    for u in ['/','/cs','/en','/terms']: k.goto(B+u);ok(k.evaluate('document.documentElement.scrollWidth')<=390,u+' fits a phone')
    k.goto(B+'/');k.screenshot(path=O+'/home-phone.png',full_page=True)
    pg.select_option('#al','en');pg.wait_for_selector('h1:has-text("Account")');pg.click('text=Delete the account >> nth=0');pg.fill('#dp','zle');pg.click('#delf button');pg.wait_for_selector('#msg.bad');ok('Wrong' in T('#msg'),'deleting needs the password');pg.click('#out');pg.wait_for_selector('#em');ok('Sign in' in T('h1'),'signed out')
    miss=pg.evaluate('[...(_.missing||[])]');ok(not miss,'no missing translations '+str(miss));ok(not errs,'no page errors '+str(errs[:5]));b.close()
finally: srv.terminate()
print('FAILED',fails) if fails else print('ALL PASS');sys.exit(bool(fails))
