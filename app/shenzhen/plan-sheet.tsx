"use client";
import {useState} from 'react';
import {planExamples} from '../../lib/operations/map-floors.mjs';

const sourceSheets:Record<string,{name:string;url:string}[]>={
 'osm-146862823':[
  {name:'2F venue plan',url:'https://www.szcec.com/thinkitcmsresource/image/20241119/1043460610878078976.jpg'},
  {name:'1F / 5F / 6F venue plans',url:'https://www.szcec.com/thinkitcmsresource/image/20241119/1043460423338164224.jpg'}],
 'osm-456331569':[
  {name:'+10 m architectural plan',url:'https://oss.gooood.cn/uploads/2016/10/P_0711_plan-level-10-%E5%89%AF%E6%9C%AC-650x554.jpg'},
  {name:'+30 m architectural plan',url:'https://oss.gooood.cn/uploads/2016/10/P_0711_plan-level-30-%E5%89%AF%E6%9C%AC-650x527.jpg'}],
 'osm-146867409':[
  {name:'2F auditorium seating diagram',url:'https://www.szyyt.com/vancheerfile/Images/2024/12/2024123009420960.jpg'}]
};
export function PlanSheet({id,source}:{id:string;source:string}){
 const [sheet,setSheet]=useState(''),[failed,setFailed]=useState(false);
 const choices=sourceSheets[id]??[];
 const venue=planExamples.find(item=>item.id===id)?.venue;
 const levels=venue?Array.from({length:venue.above+venue.below},(_,i)=>i<venue.above?venue.above-i:-(i-venue.above+1)):[];
 const sheetsByLevel:Record<number,number>=id==='osm-146862823'?{1:1,2:0,5:1,6:1}:{};
 function selectSheet(url:string){setFailed(false);setSheet(url);}
 return <div className="fp-plan-sheet">
  {venue&&<section className="fp-storey-section" aria-label="Venue storey diagram"><div><h3>Whole-venue storeys</h3>
   <p>Equal bands show the published count. Building heights and room positions cannot be read from this diagram.</p>
   <a href={venue.url} target="_blank" rel="noreferrer">{venue.publisher}</a></div>
   <ol>{levels.map(n=>{const drawing=choices[sheetsByLevel[n]];
    return <li key={n} data-below={n<0}><span>{n>0?'Above ground '+n:'Below ground '+(-n)}</span>{drawing&&<button onClick={()=>selectSheet(drawing.url)}>Open {n}F sheet</button>}</li>;
   })}</ol></section>}
  <label>Public reference sheet<select value={sheet} onChange={event=>selectSheet(event.target.value)}>
   <option value="">Choose a drawing</option>{choices.map(s=><option key={s.url} value={s.url}>{s.name}</option>)}
  </select></label>
  {sheet&&<figure>{failed?<p>The publisher’s image could not load here.</p>:<img src={sheet} referrerPolicy="no-referrer" alt={choices.find(s=>s.url===sheet)?.name} onError={()=>setFailed(true)}/>}
   <figcaption>Publisher’s reference drawing · alignment to the map is unverified. <a target="_blank" rel="noreferrer" href={source}>Open source</a></figcaption></figure>}
 </div>;
}
