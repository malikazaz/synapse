import {test,expect} from '@playwright/test';
test('Passmedicine review and confidence-scoped bulk decisions work on phone and desktop',async({page})=>{
  const actor={id:'test',email:'student@example.test'},topics=[{id:'C1',type:'Condition',label:'Example'}];
  const questions=[.9,.65].map((confidence,i)=>({category:'Specialty',subcategory:'Section',externalQuestionId:String(i),topicTitle:'Example '+i,
    mappings:[{role:'primary',synapse_topic_id:'C1',ukmla_condition:'C1',domain:'recognition',confidence,revision:'rev'+i,status:'proposed'}]}));
  const writes=[];
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/external/decisions'){const d=route.request().postDataJSON().decisions;writes.push(d);for(const m of d)questions[+m.externalQuestionId].mappings[0].status='confirmed';}
    const replies={'/api/status':{actor,connected:true},'/api/sync':{jobs:[]},'/api/topics':topics,'/api/study-settings':{exams:[],activeBlocks:[]},
      '/api/external/review':{questions,totalQuestions:2,totalAttempts:2,unconfirmedMappings:questions.filter(q=>q.mappings[0].status==='proposed').length,lastSnapshot:null,drift:[]},
      '/api/external/question':{stem:'Private test stem',correct_answer:'B',attempts:[{answered_on:'2026-11-24',chosen_answer:'C',result:'incorrect'}]},'/api/external/decisions':{count:1}};
    await route.fulfill({json:replies[path]??[]});
  });
  await page.goto('/?view=passmedicine');await expect(page.getByRole('heading',{name:'Passmedicine',exact:true})).toBeVisible();
  await page.getByText('Example 0',{exact:true}).click();await expect(page.getByText('Private test stem')).toBeVisible();await expect(page.getByText(/your answer C/)).toBeVisible();
  await page.getByText('Bulk confirmation',{exact:true}).click();await page.getByRole('button',{name:'Confirm 1 matching proposals'}).click();
  await expect.poll(()=>writes.length).toBe(1);expect(writes[0][0].externalQuestionId).toBe('0');
  await page.getByLabel('Mapping status').selectOption('proposed');await expect(page.locator('#pmRows')).toContainText('Example 1');await expect(page.locator('#pmRows')).not.toContainText('Example 0');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('condition heatmap separates scored and coverage-only external evidence',async({page})=>{
  const base={id:'C1',type:'Condition',label:'Example',blocks:[],systems:[],aliases:[],status:'Untested',domains:[],coverage:0,evidenceCount:0,accuracy:null};
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),include=url.searchParams.get('includeExternal')!=='false';
    const replies={'/api/status':{actor:{id:'test'},connected:true},'/api/curriculum':{blocks:[],items:[]},'/api/progress':[{...base,coverageBySource:{native:{seen:0,correct:0},external:{seen:include?1:0,correct:0}}}]};
    await route.fulfill({json:replies[url.pathname]??[]});
  });
  await page.goto('/?view=progress');await page.getByText('Condition coverage heatmap',{exact:true}).click();
  await expect(page.locator('#conditionHeat')).toContainText('1 seen · 0 with a correct answer · 0 untested');
  await page.getByLabel('Evidence source').selectOption('native');await expect(page.locator('#conditionHeat')).toContainText('0 seen · 0 with a correct answer · 1 untested');
  await page.getByLabel('Evidence source').selectOption('external');await page.getByLabel('Include Passmedicine in competency').uncheck();
  await expect(page.locator('#conditionHeat')).toContainText('0 seen · 0 with a correct answer · 1 untested');
});

test('tag differences show provenance and bulk reset requires approval',async({page})=>{
  const posts=[],topics=[{id:'C1',type:'Condition',label:'Old topic'}];
  const q={externalQuestionId:'17',category:'MSK',topicTitle:'Example',sourceTags:{conditions:['Fractures'],presentations:[],aocp_aopk:['Assessment']},
    different:['r'],mappings:[{role:'primary',source:'assistant',status:'confirmed',domain:'recognition',synapse_topic_id:'C1',revision:'r'}],canReset:true,resetVersion:'version'};
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/external/reset-tags'){posts.push(route.request().postDataJSON());q.different=[];q.canReset=false;}
    const data={'/api/status':{actor:{id:'fixture'},connected:true},'/api/topics':topics,'/api/external/review':{trustPassmedicineTags:true,questions:[q],totalQuestions:1,totalAttempts:1,unconfirmedMappings:0},'/api/external/reset-tags':{changed:1}};
    await route.fulfill({json:data[path]??[]});
  });
  await page.goto('/?view=passmedicine');
  await page.getByLabel('Differs from Passmed tag').check();
  await expect(page.getByText(/Conditions · Fractures/)).toBeVisible();
  const bulk=page.getByRole('button',{name:'Reset all to Passmed tags (1)',exact:true});
  page.once('dialog',d=>d.dismiss());await bulk.click();expect(posts).toHaveLength(0);
  page.once('dialog',d=>d.accept());await bulk.click();await expect.poll(()=>posts.length).toBe(1);
  expect(posts[0].questions).toEqual([{externalQuestionId:'17',version:'version'}]);
  await expect(page.getByRole('button',{name:'Reset all to Passmed tags (0)',exact:true})).toBeDisabled();
});
