'use strict';
const brand = require('../config/brand.json');
const { problem } = require('./studio-network');
const FORMATS = { markdown:['md','text/markdown'],txt:['txt','text/plain'],json:['json','application/json'],csv:['csv','text/csv'],html:['html','text/html'],pdf:['pdf','application/pdf'],docx:['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],xlsx:['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],pptx:['pptx','application/vnd.openxmlformats-officedocument.presentationml.presentation'] };
function nameFor(value,extension) { const name=String(value||'Studio document').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,'-').replace(/\.[a-z0-9]{1,8}$/i,'').trim().slice(0,130);return (name||'Studio document')+'.'+extension; }
function text(value,maximum=30000) { if(typeof value!=='string'||Buffer.byteLength(value)>maximum) throw problem('ARTIFACT_CONTENT_REQUIRED','Provide text within the artifact size limit.');return value; }
async function pdf(content,title) {
  const {PDFDocument,StandardFonts,rgb}=require('pdf-lib'),doc=await PDFDocument.create();doc.setTitle(title);doc.setCreator(brand.name);
  const regular=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);let page,y;
  const next=()=>{page=doc.addPage([612,792]);y=744;page.drawText(brand.name,{x:48,y:25,size:8,font:regular,color:rgb(.4,.4,.4)});};next();
  try {
    for(const source of content.split(/\r?\n/)) {
      const heading=/^(#{1,3})\s+/.exec(source),size=heading?18-heading[1].length*2:10.5,font=heading?bold:regular;
      const value=source.replace(/^#{1,6}\s+/,'').replace(/^[-*]\s+/,'• ');let line='';
      const emit=()=>{if(y<55)next();if(line)page.drawText(line,{x:48,y,size,font,color:rgb(.07,.07,.07)});y-=size*1.5;line='';};
      for(const word of value.split(/\s+/)) {
        if(!word)continue;
        if(font.widthOfTextAtSize(word,size)>516){if(line)emit();for(const char of word){if(font.widthOfTextAtSize(line+char,size)>516)emit();line+=char;}}
        else if(line&&font.widthOfTextAtSize(line+' '+word,size)>516){emit();line=word;}else line+=(line?' ':'')+word;
      }
      emit();if(!value)y-=4;if(heading)y-=4;
      if(doc.getPageCount()>80)throw problem('ARTIFACT_TOO_LONG','This document exceeds 80 pages. Split it into sections.',413);
    }
  } catch(error) {if(error.studioSafe)throw error;throw problem('PDF_FONT_UNSUPPORTED','This PDF contains characters outside the built-in font. Create a DOCX file to preserve those characters.',400);}
  return Buffer.from(await doc.save());
}
async function docx(content,title) {
  const {Document,Paragraph,TextRun,HeadingLevel,Packer}=require('docx');
  const children=content.split(/\r?\n/).map(line=>{const h=/^(#{1,3})\s+(.*)/.exec(line),bullet=/^[-*]\s+(.*)/.exec(line);return new Paragraph({...(h?{heading:HeadingLevel['HEADING_'+h[1].length]}:{}),...(bullet?{bullet:{level:0}}:{}),children:[new TextRun(h?h[2]:bullet?bullet[1]:line)],spacing:{after:100}});});
  return Packer.toBuffer(new Document({creator:brand.name,title,styles:{default:{document:{run:{font:'Aptos',size:22},paragraph:{spacing:{line:300}}}}},sections:[{properties:{page:{margin:{top:1080,right:1080,bottom:1080,left:1080}}},children}]}));
}
async function xlsx(data,title) {
  if(!Array.isArray(data?.sheets)||!data.sheets.length||data.sheets.length>12)throw problem('INVALID_SPREADSHEET','Provide one to twelve sheets with names and rows.');
  const ExcelJS=require('exceljs'),workbook=new ExcelJS.Workbook();workbook.creator=brand.name;workbook.title=title;
  for(let i=0;i<data.sheets.length;i++) {
    const source=data.sheets[i];if(!Array.isArray(source.rows)||source.rows.length>2000)throw problem('INVALID_SPREADSHEET','Each sheet supports up to 2,000 rows.');
    const sheet=workbook.addWorksheet(String(source.name||'Sheet '+(i+1)).replace(/[\/*?:\[\]]/g,' ').slice(0,31));
    for(const row of source.rows){if(!Array.isArray(row)||row.length>40)throw problem('INVALID_SPREADSHEET','Each row supports up to 40 cells.');sheet.addRow(row.map(value=>{if(value===null||typeof value==='number'||typeof value==='boolean')return value;if(typeof value==='object'&&typeof value.formula==='string'){if(value.formula.length>1000||/\[|HYPERLINK\s*\(|WEBSERVICE\s*\(|DDE\s*\(/i.test(value.formula))throw problem('INVALID_FORMULA','Use workbook-local formulas.');return {formula:value.formula.replace(/^=/,''),...(typeof value.result==='number'?{result:value.result}:{})};}return String(value??'').slice(0,10000);}));}
    if(sheet.rowCount){sheet.getRow(1).font={name:'Calibri',size:11,bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF111111'}};sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,sheet.rowCount),column:Math.max(1,sheet.columnCount)}};}
    sheet.columns.forEach(column=>{let width=12;column.eachCell({includeEmpty:false},cell=>{width=Math.min(50,Math.max(width,String(cell.text||'').length+2));});column.width=width;});
  }
  workbook.calcProperties.fullCalcOnLoad=true;return Buffer.from(await workbook.xlsx.writeBuffer());
}
async function pptx(data,title) {
  if(!Array.isArray(data?.slides)||!data.slides.length||data.slides.length>30)throw problem('INVALID_PRESENTATION','Provide one to thirty slides.');
  const PptxGenJS=require('pptxgenjs'),deck=new PptxGenJS();deck.layout='LAYOUT_WIDE';deck.author=brand.name;deck.subject=title;deck.title=title;deck.company=brand.name;deck.lang='en-CA';deck.theme={headFontFace:'Aptos Display',bodyFontFace:'Aptos',lang:'en-CA'};
  for(let i=0;i<data.slides.length;i++) {
    const source=data.slides[i],slide=deck.addSlide();slide.background={color:'FFFFFF'};
    const heading=String(source.title||'').slice(0,160),body=Array.isArray(source.body)?source.body.map(String).join('\n'):String(source.body||'');
    if(body.length>2400)throw problem('SLIDE_TOO_LONG','Keep each slide under 2,400 characters or split it into more slides.');
    slide.addShape(deck.ShapeType.rect,{x:0,y:0,w:13.333,h:.18,line:{color:'FFD21F'},fill:{color:'FFD21F'}});
    slide.addText(heading,{x:.65,y:.55,w:12,h:1.1,fontSize:30,bold:true,color:'111111',margin:0,breakLine:false,fit:'shrink'});
    slide.addText(body,{x:.7,y:1.95,w:11.95,h:4.7,fontSize:body.length>1200?16:22,color:'2B2B2B',margin:0,paraSpaceAfterPt:16,breakLine:false,fit:'shrink',valign:'top'});
    slide.addText(brand.name,{x:.7,y:7,w:10,h:.2,fontSize:10,color:'6B6B6B'});slide.addText(String(i+1),{x:12,y:7,w:.6,h:.2,fontSize:10,color:'6B6B6B',align:'right'});
    if(source.notes)slide.addNotes(String(source.notes).slice(0,6000));
  }
  return Buffer.from(await deck.write({outputType:'nodebuffer',compression:true}));
}
async function compile(value) {
  if(!FORMATS[value.format])throw problem('ARTIFACT_FORMAT','Choose a supported file format.');
  const [extension,mime]=FORMATS[value.format],name=nameFor(value.name,extension);let content;
  if(value.format==='xlsx')content=await xlsx(value.data,value.name);
  else if(value.format==='pptx')content=await pptx(value.data,value.name);
  else if(value.format==='json'){let data=value.data;if(data===undefined){try{data=JSON.parse(text(value.content));}catch{throw problem('INVALID_JSON','Provide valid JSON.');}}content=Buffer.from(JSON.stringify(data,null,2));}
  else {const source=text(value.content);content=value.format==='pdf'?await pdf(source,value.name):value.format==='docx'?await docx(source,value.name):Buffer.from(source);}
  if(content.length>20971520)throw problem('ARTIFACT_TOO_LARGE','This generated file exceeds 20 MB.',413);
  return {name,mime,content};
}
module.exports={compile,FORMATS,nameFor,pdf,docx,xlsx,pptx};
