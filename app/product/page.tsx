import type {Metadata} from 'next';
import {requireChatGPTUser} from '../chatgpt-auth';
import './product.css';

export const metadata: Metadata = {title:'Firemask — Connected prototype',description:'A building-pilot prototype that puts the latest device report, its source and its limitations on one screen.'};
export const dynamic = 'force-dynamic';

const workflow = [
  ['Capture', 'The prototype reports a device ID, time and available environmental readings. An invalid or missing sample is shown as missing, not zero.'],
  ['Label', 'The pilot keeps direct device reports, recorded captures and synthetic exercises separate. Connection freshness is not a measure of sensor validity.'],
  ['Review', 'The private dashboard presents the last report and device history. A location label can be manually entered and may identify only a district.']
];
const questions = [
  ['Is the pictured mask ready to wear?', 'No. The image is a design render. The building pilot does not establish protective performance, calibration or certification.'],
  ['Does the dashboard locate someone indoors?', 'No. A manually reported district or an estimated floor is not verified indoor positioning or real-time tracking.'],
  ['Does Firemask notify responders or predict fires?', 'No. The pilot does not connect to emergency services and does not provide validated fire prediction or emergency instructions.'],
  ['What can the team demonstrate today?', 'Review the recorded dashboard evidence or use a clearly labeled exercise. Show a live feed only after checking a fresh report and its source.']
];

export default async function ProductPage() {
  await requireChatGPTUser('/product');
  return <main className="fmp">
    <header className="fmp-header fmp-width">
      <a className="fmp-brand" href="/product"><span aria-hidden="true"/>Firemask</a>
      <nav aria-label="Product navigation"><a href="#workflow">How it works</a><a href="#evidence">Pilot evidence</a><a href="#faq">FAQ</a></nav>
      <a className="fmp-button fmp-outline" href="/devices">Open pilot</a>
    </header>
    <section className="fmp-hero fmp-width">
      <div className="fmp-intro">
        <p className="fmp-kicker">Connected prototype · Private building pilot</p>
        <h1>See what the device last reported.</h1>
        <p className="fmp-lede">Firemask explores how a connected mask prototype could report its status to a building team. See what was received, when it arrived and what still needs verification.</p>
        <div className="fmp-actions"><a className="fmp-button fmp-primary" href="/devices">Explore the dashboard</a><a className="fmp-button fmp-outline" href="#example">Read a sample report</a></div>
      </div>
      <figure className="fmp-render"><img src="/factory-mask.png" alt="Firemask design render with a red housing and face support" width="3840" height="2162"/><figcaption>Design render · Not evidence of a completed or certified device</figcaption></figure>
    </section>
    <section className="fmp-band"><div className="fmp-width fmp-thesis"><h2>A recent report is not the same as a valid reading.</h2><p>Building teams need to distinguish a missing measurement from a zero reading, and an exercise from a device report. The pilot puts that context next to the reading instead of hiding it behind a status light.</p></div></section>
    <section className="fmp-width fmp-section" id="workflow">
      <p className="fmp-kicker">The workflow</p><h2>From prototype to dashboard</h2>
      <div className="fmp-cards">{workflow.map(([title,body])=><article key={title}><h3>{title}</h3><p>{body}</p></article>)}</div>
    </section>
    <section className="fmp-width fmp-section fmp-evidence" id="evidence">
      <div><p className="fmp-kicker">Pilot evidence</p><h2>What the pilot has shown</h2><p>A saved December 10 dashboard view displayed a timestamped prototype report, a manually reported district label, estimated CO₂, reported TVOC and a device history. A separate training exercise was labeled independently.</p><p>That snapshot shows what the interface displayed. It does not establish that the prototype is currently connected, that the location was measured or that the sensor readings were calibrated.</p><a className="fmp-button fmp-outline" href="/response">View response display</a></div>
      <div className="fmp-sample" id="example"><p className="fmp-kicker">Synthetic training example</p><h3>One report, three checks</h3><p>Open each field to interpret the report. This example is invented; it does not connect to a device.</p>
        <details open><summary>Source <span>Exercise only</span></summary><p>Never interpret an exercise as proof that a physical device is online.</p></details>
        <details><summary>Location <span>Training district</span></summary><p>This label is manually entered. It is not a measured position or a room assignment.</p></details>
        <details><summary>Measurement <span>Unavailable</span></summary><p>There is no usable measurement in this example. Unavailable does not mean zero or safe.</p></details>
      </div>
    </section>
    <section className="fmp-band" id="faq"><div className="fmp-width fmp-section fmp-faq">
      <div><p className="fmp-kicker">Prototype limits</p><h2>Questions, answered.</h2></div>
      <div>{questions.map(([q,a])=><details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
    </div></section>
    <footer className="fmp-width fmp-footer"><div><strong>Firemask building pilot</strong><p>Prototype demonstration only. Do not use it for emergency decisions.</p></div><a className="fmp-button fmp-primary" href="/devices">Open the private pilot</a></footer>
  </main>;
}
