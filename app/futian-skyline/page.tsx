import {requireChatGPTUser} from '../chatgpt-auth';
import './skyline.css';

export const dynamic='force-dynamic';
export const metadata={title:'Firemask | Futian skyline'};

export default async function FutianSkyline(){
  await requireChatGPTUser('/futian-skyline');
  return <main className="skyline-page">
    <header>
      <div><h1>Futian skyline</h1><p>Firemask presentation render</p></div>
      <nav aria-label="Presentation"><a href="/response?area=futian">Futian response</a><a className="skyline-download" href="/shenzhen/futian-skyline.jpg" download="Futian Skyline.jpg">Download 4K image</a></nav>
    </header>
    <figure>
      <img src="/shenzhen/futian-skyline.jpg" width={3840} height={2160} alt="Oblique 3D render of Shenzhen’s Futian District with subtle labels for its major skyscrapers."/>
      <figcaption>Building footprints from <a href="https://docs.overturemaps.org/guides/buildings/">Overture Maps and OpenStreetMap contributors</a>. Boundaries from <a href="https://datav.aliyun.com/portal/school/atlas/area_selector">DataV</a>. Façades and some heights are modeled for the illustration.</figcaption>
    </figure>
  </main>;
}
