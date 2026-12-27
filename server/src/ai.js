import 'dotenv/config';
// Optional AI provider. Match scoring and delivery generation never wait for this call.
export async function askModel(prompt){
  if(process.env.AI_PROVIDER!=='gemini'||!process.env.GEMINI_API_KEY) return null;
  const model=process.env.GEMINI_MODEL||'gemini-2.0-flash';
  try{
    const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.2,maxOutputTokens:140}}),signal:AbortSignal.timeout(4500)});
    if(!r.ok) return null; const j=await r.json(); return j.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join(' ').trim()||null;
  }catch{return null;}
}
export async function ballCommentary(ball,match){
 const outcome=ball.wicket?`WICKET! ${ball.striker} is out (${ball.wicketType}) to ${ball.bowler}.`:ball.kind==='wide'?`WIDE! ${ball.bowler} strays down the line; one extra to ${match.battingTeam}.`:ball.runs===4?`FOUR! ${ball.striker} finds the boundary off ${ball.bowler}.`:ball.runs===6?`SIX! ${ball.striker} clears the rope against ${ball.bowler}.`:ball.runs===0?`Dot ball. ${ball.bowler} keeps ${ball.striker} scoreless on this delivery.`:`${ball.striker} takes ${ball.runs} run${ball.runs===1?'':'s'} off ${ball.bowler}.`;
 const facts=`Match: ${match.title}. Fictional demo simulation players only. Batter: ${ball.striker}; non-striker: ${ball.nonStriker}; bowler: ${ball.bowler}. Over ball: ${ball.over}.${ball.ballInOver}. Result: ${ball.result}; batter runs: ${ball.runs}; extras: ${ball.extras}; wicket: ${ball.wicket}; wicket type: ${ball.wicketType||'none'}. Score: ${match.runs}/${match.wickets} after ${match.overs} overs.`;
 const generated=await askModel(`Write one short cricket commentary line using ONLY these facts. Do not invent player names, shots, fielders, or statistics. Clearly describe the delivery result.
${facts}`);
 return generated||`${outcome} Score: ${match.runs}/${match.wickets} after ${match.overs} overs.`;
}
export async function answerMatchQuestion(question,match,balls){
 const stats=[...(match.batterStats||[])].sort((a,b)=>(b.runs||0)-(a.runs||0));
 const top=stats[0];
 const q=question.toLowerCase();
 // Reliable local answers are available even when an external AI key is not configured.
 if(/top scorer|most runs|highest scorer/.test(q)) return top?`${top.name} is the top scorer with ${top.runs} runs from ${top.balls} balls${top.isOut?' (out)':' (not out)'}.`:'No batter has scored yet.';
 if(/who.*(batting|strik|at crease)|current batter/.test(q)) return `At the crease: ${match.currentStriker||'Not available'} (striker) and ${match.currentNonStriker||'Not available'} (non-striker).`;
 if(/who.*(bowl|bowler)|current bowler/.test(q)) return match.currentBowler?`${match.currentBowler} is the current bowler.`:'Bowler information is not available.';
 if(/run rate/.test(q)) return `The current run rate is ${Number(match.runRate||0).toFixed(2)} runs per over.`;
 if(/how many.*(wicket|out)/.test(q)) return `${match.wickets} wicket${match.wickets===1?' has':'s have'} fallen.`;
 if(/score|how many runs|total runs/.test(q)) return `${match.battingTeam} have scored ${match.runs}/${match.wickets} in ${match.overs} overs.`;
 const recent=balls.slice(0,12).reverse().map(b=>`${b.over}.${b.ballInOver} ${b.striker||'batter'} vs ${b.bowler||'bowler'}: ${b.result|| (b.wicket?'WICKET':`${b.runs+b.extras} runs`)}`).join('; ');
 const facts=`Match ${match.title}; score ${match.runs}/${match.wickets}; overs ${match.overs}; run rate ${Number(match.runRate||0).toFixed(2)}; current batters ${match.currentStriker||'unknown'} and ${match.currentNonStriker||'unknown'}; bowler ${match.currentBowler||'unknown'}; batter scorecard ${stats.map(x=>`${x.name}: ${x.runs} runs from ${x.balls} balls${x.isOut?' out':' not out'}`).join('; ')}; recent deliveries: ${recent||'none'}.`;
 const generated=await askModel(`Answer using ONLY supplied match data. Never invent names or numbers. If unavailable, say you cannot determine it from available data. Keep concise.
DATA: ${facts}
QUESTION: ${question}`);
 return generated||"I can't determine that from the available match data. Try asking about the score, current batters, current bowler, run rate, wickets or top scorer.";
}
export async function moderateText(text){
 const blocked=[/\b(kill yourself|go die)\b/i,/\b(fuck|shit|bitch|asshole)\b/i];
 if(blocked.some(rx=>rx.test(text))) return true;
 const verdict=await askModel(`Classify this fan chat message for abusive, hateful, threatening, or harassing content. Reply with exactly BLOCK or ALLOW. Message: ${text}`);
 return verdict ? /^BLOCK\b/i.test(verdict.trim()) : false;
}
