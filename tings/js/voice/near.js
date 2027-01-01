// Which saved items someone may have meant when no name fits: "my tooth thing",
// "jim" for the gym, "the shopping". These are only ever offered as buttons.
// Nothing is answered or changed because of them.
import {isFiller, plainWords, stem} from './words.js';
import {preferOpen, speakable} from './answers.js';

// Words people use for the same errand. Each row is one idea.
const SAME=('tooth teeth dental dentist|doctor doc gp physician clinic medical checkup hospital|workout exercise training gym fitness weights|'
  +'groceries grocery shopping supermarket food market|vitamins vitamin pill pills medicine meds medication tablets supplement supplements|read reading book books novel|'
  +'plants plant flowers garden watering|vacuum vacuuming hoover hoovering vac floor floors carpet rug|mom mum mother mama mommy parents|dad father papa daddy parents|flights flight plane airline trip travel vacation holiday|'
  +'report paper document writeup presentation|passport visa|lawn grass yard mow mowing|walk walking stroll|run running jog jogging|rent landlord apartment lease|standup scrum sync meeting|'
  +'expenses expense receipts reimbursement|stretch stretching yoga|meditate meditation mindfulness breathing|laundry clothes washing|dishes dishwasher plates kitchen|car vehicle auto oil mechanic|bill bills invoice payment|'
  +'email mail inbox|haircut barber hairdresser salon hair|dog puppy pet vet|cat kitten pet vet|kids children school pickup|trash garbage rubbish bin bins|lunch meal eating|dinner supper meal|breakfast meal|'
  +'bank money finance|tax taxes accountant|water drink drinking hydrate|pray prayer salah mosque|homework study studying|journal diary writing|sleep bed bedtime').split('|').map(row=>row.split(' '));
// Words that say nothing about which item is meant.
const COMMON=new Set(('call buy book finish take pay do make get go submit renew send write text plan prepare pick drop check order return schedule start work see meet bring review update set put ask find learn '
  +'play team weekly daily new time one ones item items task tasks habit habits event events appointment appointments meeting thing things stuff reminder list today tomorrow tonight yesterday week weekend month year '
  +'monday tuesday wednesday thursday friday saturday sunday morning afternoon evening night hour hours minute minutes day days later earlier next last back done move moved change cancel delete remove skip mark finished '
  +'i me you we they he she him her us have has had can could would should will want need let know like think maybe really not no yes ok okay oh well so but or if when what where why who how which about from into out off up down '
  +'high low priority urgent important long short more less early late soon now then again still already ready there here good bad much many two three four five six seven eight nine ten').split(' '));

// How a word sounds, roughly: "jim" and "gym", "vaccum" and "vacuum".
export function sound(word){
  const s=word.replace(/^(?:wr)/,'r').replace(/^(?:kn|gn|pn)/,'n').replace(/^wh/,'w').replace(/ph/g,'f').replace(/tch/g,'c').replace(/ch|sh/g,'c').replace(/gh/g,'').replace(/ck/g,'k').replace(/c(?=[eiy])/g,'s')
    .replace(/g(?=[eiy])|dg/g,'j').replace(/[cq]/g,letter=>letter==='q' ? 'k' : letter).replace(/c(?![eiy])/g,'k').replace(/x/g,'ks').replace(/z/g,'s').replace(/v/g,'f').replace(/d(?=\b|$)/g,'t').replace(/(.)\1+/g,'$1');
  return s.charAt(0).replace(/[aeiouy]/,'a')+s.slice(1).replace(/[aeiouyhw]/g,'').replace(/(.)\1+/g,'$1');
}
const root=word=>{
  let s=word.replace(/(?:ies)$/,'y').replace(/(?:ing|ed|es|s)$/,(end,at)=>at>2 ? '' : end);
  return s.length>3 ? s.replace(/e$/,'') : s;
};
const words=text=>plainWords(text).filter(word=>!isFiller(word));

// 0 is no likeness, 1 is the same word.
function alike(said,own){
  if(said===own)return 1;
  const a=root(said), b=root(own);
  if(a===b || stem(said)===stem(own))return .95;
  const size=Math.min(a.length,b.length);
  if(size>=5 && (a.startsWith(b) || b.startsWith(a)))return size>=7 ? .95 : .8;
  if(SAME.some(row=>row.includes(said) && row.includes(own)))return .75;
  if(size<3)return 0;
  const x=sound(a), y=sound(b);
  // One letter off in a long word that sounds the same: "libary", "vaccum".
  if(x===y && size>=5 && assistantLevenshtein(said,own)===1)return .96;
  if(x===y && x.length>1 && Math.abs(a.length-b.length)<3)return .7;
  const far=assistantLevenshtein(a,b), most=Math.max(a.length,b.length);
  if(a[0]===b[0] && most>=5 && far/most<=.34)return .6;
  return size>=5 && far/most<=.4 && assistantLevenshtein(x,y)<=1 && x.length>=3 && x[0]===y[0] ? .5 : 0;
}

// The saved name that was probably meant by a misspelled one: "libary".
export function spelledLike(said,names){
  const best=names.map(name=>({name,score:alike(said.toLowerCase(),name.toLowerCase())})).filter(row=>row.score>=.5 && row.score!==.75).sort((a,b)=>b.score-a.score);
  return best.length===1 || best[0]?.score>best[1]?.score ? best[0].name : null;
}

// [{hid, score}] for the items that share a telling word with what was said, the
// best first. `words` matched, `weak` are those that only mean or sound the same,
// `idea` that all of them do, and `full` says that no telling word of the name was left out.
export function nearItems(text,data,most=3){
  const all=plainWords(text), said=words(text).filter(word=>!COMMON.has(word)).map(word=>({word,parts:[word]}));
  // "Stand up" for a standup, "pass port" for a passport.
  for(let i=1;i<all.length;i++)said.push({word:all[i-1]+all[i],parts:[all[i-1],all[i]],glued:true});
  if(!said.length)return [];
  const rows=preferOpen(speakable(data).filter(row=>!isDeviceCalendarTask(row.habit))), found=[];
  for(const row of rows){
    const own=words(row.name);
    let score=0;
    const hits=new Set(), weak=new Set(), missing=[];
    let idea=true;
    for(const word of own){
      // "Call" in "Call mom" does not say which item it is.
      const weight=COMMON.has(word) && own.length>1 ? .15 : 1;
      let best=0, heard=null;
      for(const one of said){
        const like=(one.glued ? one.word===word || root(one.word)===root(word) ? .95 : 0 : alike(one.word,word))*weight;
        if(like>best){best=like;heard=one;}
      }
      if(best<.45){if(weight===1)missing.push(word);continue;}
      if(Math.abs(best/weight-.75)>.001)idea=false;
      if(best/weight<.95)heard.parts.forEach(part=>weak.add(part));
      score=Math.max(score,best)+(hits.size ? .05 : 0);
      heard.parts.forEach(part=>hits.add(part));
    }
    if(score)found.push({hid:row.hid,name:row.name,score,words:[...hits],weak:[...weak],full:!missing.length,idea});
  }
  // "The team meeting" holds no telling word, but still points at the team standup.
  if(!found.length)for(const row of rows){
    const own=plainWords(row.name), hits=all.filter(word=>COMMON.has(word) && word.length>3 && !isFiller(word) && own.some(one=>one===word || stem(one)===stem(word) || SAME.some(same=>same.includes(one) && same.includes(word)))), plain=hits.filter(word=>!/day$|^(?:this|that|them|time|work|move|make|take|next|week|done|over|call|change|finish|book|submit|return|mark|bring|send|write|start|find|have|that|with|from|what|when)$/.test(word));
    if(plain.length)found.push({hid:row.hid,name:row.name,score:.5+Math.min(.1,plain.length*.05),words:plain});
  }
  found.sort((a,b)=>b.score-a.score);
  return found.filter(row=>row.score>=found[0].score-.3).slice(0,most);
}
