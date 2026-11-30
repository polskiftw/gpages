'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');
const app = readFileSync(join(__dirname, '..', 'recipe-planner.js'), 'utf8')+'\n'+
  readFileSync(join(__dirname, '..', 'app.js'), 'utf8');
const {buildIngredientIndex,makePlanner}=require('../recipe-planner.js');
const {finalizePayload,parsePayload}=require('../scripts/build_search_index.js');
const lantern = "Jack 'O Lantern";
const queries = ["Jack O' Lantern", 'Jack O’ Lantern', 'JACK O LANTERN', lantern];

function start(overrides={}) {
  const viewButtons = ['projects', 'components', 'fishable', 'remaining'].map(view => makeNode({view}));
  const nodes = new Map();
  function makeNode(dataset = {}) {
    const listeners = new Map();
    return {
      value: '', checked: false, style: {}, dataset, classList: {toggle() {}},
      addEventListener: (event, listener) => listeners.set(event, listener),
      emit: event => listeners.get(event)(),
    };
  }
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll(selector) { return selector === '.segments button' ? viewButtons : []; },
  };
  const sources = {
    fish: {name: 'Radar', type: 'Loot', fish: true, fishSource: "Fisher's Crate", source: 'Fishing'},
    land: {name: 'Spider Fang', type: 'Loot', fish: false, source: "Spider's Nest"},
  };
  const window = {
    TERRARIA_RECIPE_DATA: {
      nodes: [[lantern, 1, 1], ['Hanging ' + lantern, 1, 0]],
      recipes: [{r: lantern, s: 'Work Bench', i: [['Pumpkin', 1]]},
        {r: 'Hanging ' + lantern, s: 'Work Bench', i: [[lantern, 1]]}],
    },
    TERRARIA_ENRICHMENT: {items: sources},
  };
  Object.assign(window,overrides);
  const localStorage = {getItem: () => null};
  runInNewContext(app, {window, document, localStorage, scrollTo() {}});
  return {
    render(query, view) {
      if (view) viewButtons.find(button => button.dataset.view === view).emit('click');
      const search = document.querySelector('#search');
      search.value = query;
      search.emit('input');
      return document.querySelector('#content').innerHTML;
    },
  };
}

test('Projects and Components accept straight, curly, relocated and absent apostrophes', () => {
  const page = start();
  for (const view of ['projects', 'components']) {
    for (const query of queries) {
      const result = page.render(query, view);
      assert.match(result, /class="projecttitle">Jack &#039;O Lantern</, query);
      assert.equal(result.includes('class="projecttitle">Hanging Jack &#039;O Lantern<'), view === 'components');
    }
    assert.match(page.render(' Pumpkin ', view), /class="projecttitle">Jack &#039;O Lantern</);
    assert.match(page.render('invalid search', view), /No craftables match/);
  }
});

test('Fishable and Remaining normalize source text but preserve its display', () => {
  const page = start();
  for (const query of ["Fisher's Crate", 'Fisher’s Crate', 'Fishers Crate']) {
    assert.match(page.render(query, 'fishable'), /class="itemname">Radar</);
  }
  for (const query of ["Spider's Nest", 'Spider’s Nest', 'Spiders Nest', 'Spider Fang']) {
    const result = page.render(query, 'remaining');
    assert.match(result, /class="itemname">Spider Fang</);
    assert.match(result, /Spider&#039;s Nest/);
  }
  assert.match(page.render('invalid search', 'remaining'), /No landlocked ingredients match/);
});

const tiedGraph={
  generatedAt:'2026-11-25T10:25:08Z',
  nodes:[['Tie',1,0],['Outer recipe',1,1],['Curated craft',1,1]],
  recipes:[
    {r:'Tie',s:'Ä station',a:1,i:[['Amber leaf',1]]},
    {r:'Tie',s:'Z station',a:1,i:[['Zinc leaf',1]]},
    {r:'Outer recipe',s:'By hand',a:1,i:[['Tie',2]]},
    {r:'Curated craft',s:'By hand',a:1,i:[['Generic leaf',1]]},
  ],
};
const curated={items:{keep:{name:'Original ingredient'}},projects:[{name:'Curated craft',items:[['keep',1]]}]};

test('exact expanded ingredient matching, including nested deterministic recipe ties', () => {
  const planner=makePlanner(tiedGraph.recipes);
  assert.deepEqual([...planner.planItem('Outer recipe').leaves],[['Zinc leaf',2]]);
  const index=buildIngredientIndex(tiedGraph,curated.projects,curated.items);
  for(const searchIngredients of [index,undefined,{...index,v:1},{...index,rows:[[],[-1],[]]}]){
    const page=start({TERRARIA_RECIPE_DATA:{...tiedGraph,searchIngredients},TERRARIA_ENRICHMENT:curated});
    assert.match(page.render('zinc leaf','projects'),/class="projecttitle">Outer recipe</);
    assert.doesNotMatch(page.render('amber leaf','projects'),/class="projecttitle">Outer recipe</);
    assert.doesNotMatch(page.render('zinc leaf zinc leaf','projects'),/class="projecttitle">Outer recipe</);
  }
});

test('a stale index with a renamed curated ingredient falls back even if its ID still matches', () => {
  const index=buildIngredientIndex(tiedGraph,curated.projects,curated.items);
  const page=start({TERRARIA_RECIPE_DATA:{...tiedGraph,searchIngredients:index},
    TERRARIA_ENRICHMENT:{...curated,items:{keep:{name:'Renamed ingredient'}}}});
  assert.match(page.render('renamed ingredient','projects'),/class="projecttitle">Curated craft</);
  assert.doesNotMatch(page.render('original ingredient','projects'),/class="projecttitle">Curated craft</);
});

test('final timestamp changes only when recipes or the ingredient index change', () => {
  const encode=value=>'window.TERRARIA_RECIPE_DATA='+JSON.stringify(value)+';\n';
  const current=encode(tiedGraph);
  const old=encode({...tiedGraph,generatedAt:'2026-11-23T22:02:42Z'});
  const initial=finalizePayload(old,curated);
  const indexed=finalizePayload(current,curated,old);
  assert.equal(parsePayload(indexed).generatedAt,tiedGraph.generatedAt);
  assert.notEqual(indexed,old);
  assert.equal(finalizePayload(current,curated,initial),initial);
  const obsolete=encode({...parsePayload(initial),searchIngredients:{v:1}});
  assert.equal(parsePayload(finalizePayload(current,curated,obsolete)).generatedAt,tiedGraph.generatedAt);
});

test('missing or incomplete recipe planner shows a reload notice without touching saved lists', () => {
  const entryPoint=readFileSync(join(__dirname, '..', 'app.js'), 'utf8');
  for (const planner of [undefined, {SEARCH_INDEX_VERSION:2,makePlanner() {assert.fail('incomplete planner used')}}]) {
    const classes=new Set();
    const status={
      setAttribute: (name,value) => {status[name]=value},
      classList: {add: (...names) => names.forEach(name => classes.add(name))},
    };
    const dataLine={textContent:'Recipe data: loading…'};
    const originalStorage={progress:'saved',favorites:'saved'};
    const storage=new Proxy(originalStorage,{get() {assert.fail('storage accessed before planner startup')}});
    runInNewContext(entryPoint,{
      window:{TerrariaPlanner:planner},
      document:{querySelector: selector => selector==='#status'?status:selector==='#dataLine'?dataLine:{}},
      localStorage:storage,
    });
    assert.equal(status.role,'alert');
    assert.match(status.textContent,/recipe planner did not load.*reload/i);
    assert.ok(classes.has('warn'));
    assert.equal(dataLine.textContent,'');
  }
});
