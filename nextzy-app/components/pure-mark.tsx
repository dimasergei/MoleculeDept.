export default function PureMark({home=false}:{home?:boolean}){
 const mark=<svg aria-hidden="true" viewBox="0 0 30 27" width="30" height="27" fill="currentColor">
  <path d="M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z"/>
 </svg>;
 return home?<a className="pure-wordmark grid size-11 place-items-center" href="/" aria-label="Pure Labs home">{mark}</a>:
  <span className="pure-wordmark" role="img" aria-label="Pure Labs">{mark}</span>;
}
