const {contentOf,contentTitle,contentStatus}=require('./presentation-content.cjs');
const deckSummary=p=>({id:p.id,name:p.name,ratio:p.ratio,accent:p.accent,slides:p.slides.length});
const slideSummary=(s,i)=>({id:s.id,index:i,background:s.background,elements:s.elements.length,hasNotes:!!s.notes,title:contentTitle(s),objective:contentOf(s).objective,contentStatus:contentStatus(s)});
module.exports={deckSummary,slideSummary};
