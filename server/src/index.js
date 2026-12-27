import 'dotenv/config';
import express from 'express'; import http from 'node:http'; import cors from 'cors'; import helmet from 'helmet'; import mongoose from 'mongoose'; import bcrypt from 'bcryptjs'; import jwt from 'jsonwebtoken';
import {Server} from 'socket.io'; import rateLimit from 'express-rate-limit';
import {User,Match,Ball,Prediction,Chat} from './models.js'; import {ballCommentary,answerMatchQuestion,moderateText} from './ai.js';
const app=express(),server=http.createServer(app); const io=new Server(server,{cors:{origin:process.env.CLIENT_ORIGIN||'*'}});
app.use(helmet()); app.use(cors({origin:process.env.CLIENT_ORIGIN||'*'})); app.use(express.json({limit:'30kb'}));
app.use('/api/auth',rateLimit({windowMs:60000,max:20})); app.use('/api/matches/:id/chat',rateLimit({windowMs:10000,max:5,standardHeaders:true,legacyHeaders:false}));
const secret=process.env.JWT_SECRET||'dev-only-change-this-secret';
const sign=u=>jwt.sign({id:u._id,role:u.role,name:u.name},secret,{expiresIn:'7d'});
function auth(req,res,next){const h=req.headers.authorization||'';try{req.user=jwt.verify(h.startsWith('Bearer ')?h.slice(7):'',secret);next();}catch{return res.status(401).json({error:'Unauthorized'});}}
const admin=(req,res,next)=>req.user?.role==='admin'?next():res.status(403).json({error:'Admin only'});
const validId=id=>mongoose.isValidObjectId(id);
const score=m=>({runs:m.runs,wickets:m.wickets,overs:m.overs,runRate:m.runRate,innings:m.innings,status:m.status,currentStriker:m.currentStriker,currentNonStriker:m.currentNonStriker,currentBowler:m.currentBowler,batterStats:m.batterStats});
const DEMO_BATTERS=['A. Dev','K. Sharma','R. Kumar','V. Iyer','S. Patel','M. Rao','N. Singh','P. Das','D. Nair','H. Mehta','T. Khan'];
const DEMO_BOWLERS=['R. Menon','A. Khan','S. Joshi','M. Das','V. Rao'];
const initialBatterStats=()=>DEMO_BATTERS.slice(0,2).map(name=>({name,runs:0,balls:0,isOut:false}));
app.get('/api/health',(req,res)=>res.json({status:'ok'}));
app.post('/api/auth/signup',async(req,res)=>{try{const {email,password,name}=req.body||{};if(!email||!password||!name||password.length<8)return res.status(400).json({error:'name, valid email and password (8+ chars) required'});if(await User.exists({email:email.toLowerCase()}))return res.status(409).json({error:'Email already registered'});const u=await User.create({name:name.trim(),email:email.toLowerCase().trim(),passwordHash:await bcrypt.hash(password,12),role:'fan'});res.status(201).json({token:sign(u),user:{id:u._id,name:u.name,email:u.email,role:u.role}});}catch(e){res.status(400).json({error:'Could not create account'});}});
app.post('/api/auth/login',async(req,res)=>{const {email,password}=req.body||{};const u=await User.findOne({email:(email||'').toLowerCase()});if(!u||!await bcrypt.compare(password||'',u.passwordHash))return res.status(401).json({error:'Invalid email or password'});res.json({token:sign(u),user:{id:u._id,name:u.name,email:u.email,role:u.role}});});
app.get('/api/matches',async(req,res)=>res.json(await Match.find().sort({createdAt:-1}).lean()));
app.get('/api/matches/:id',async(req,res)=>{if(!validId(req.params.id))return res.status(400).json({error:'Invalid match id'});const m=await Match.findById(req.params.id).lean();if(!m)return res.status(404).json({error:'Match not found'});res.json(m);});
app.get('/api/matches/:id/balls',async(req,res)=>{const {id}=req.params;if(!validId(id))return res.status(400).json({error:'Invalid match id'});const since=Math.max(0,Number(req.query.since)||0);const balls=await Ball.find({matchId:id,seq:{$gt:since}}).sort({seq:1}).lean();res.json({balls});});
app.post('/api/matches/:id/predictions',auth,async(req,res)=>{const {id}=req.params;const {innings,over,bucket}=req.body||{};if(!validId(id)||!['0-5','6-10','11+'].includes(bucket)||!Number.isInteger(over)||over<0||!Number.isInteger(innings)||innings<1)return res.status(400).json({error:'Invalid prediction'});const m=await Match.findById(id);if(!m)return res.status(404).json({error:'Match not found'});if(m.innings!==innings||m.legalBalls!==over*6)return res.status(409).json({error:'Predictions are locked once the over starts'});try{const p=await Prediction.create({matchId:id,userId:req.user.id,innings,over,bucket});res.status(201).json(p);}catch(e){res.status(409).json({error:'One prediction per fan per over'});}});
app.get('/api/matches/:id/leaderboard',async(req,res)=>{if(!validId(req.params.id))return res.status(400).json({error:'Invalid match id'});const rows=await Prediction.aggregate([{$match:{matchId:new mongoose.Types.ObjectId(req.params.id)}},{$group:{_id:'$userId',points:{$sum:'$points'}}},{$sort:{points:-1}},{$limit:50},{$lookup:{from:'users',localField:'_id',foreignField:'_id',as:'user'}},{$unwind:'$user'},{$project:{name:'$user.name',points:1}}]);res.json({leaderboard:rows});});
app.post('/api/matches/:id/chat',auth,async(req,res)=>{const {text}=req.body||{};if(typeof text!=='string'||!text.trim()||text.length>300)return res.status(400).json({error:'Message must be 1–300 characters'});if(await moderateText(text))return res.status(422).json({error:'Message blocked by chat moderation'});const m=await Match.findById(req.params.id);if(!m)return res.status(404).json({error:'Match not found'});const msg=await Chat.create({matchId:m._id,userId:req.user.id,name:req.user.name,text:text.trim()});io.to(`match:${m.id}`).emit('chat',msg);res.status(201).json(msg);});
app.get('/api/matches/:id/chat',async(req,res)=>{const messages=await Chat.find({matchId:req.params.id}).sort({createdAt:-1}).limit(50).lean();res.json({messages:messages.reverse()});});
app.post('/api/matches/:id/ask',async(req,res)=>{const {question}=req.body||{};if(typeof question!=='string'||!question.trim()||question.length>500)return res.status(400).json({error:'Question must be 1–500 characters'});const m=await Match.findById(req.params.id);if(!m)return res.status(404).json({error:'Match not found'});const balls=await Ball.find({matchId:m._id}).sort({seq:-1}).limit(12).lean();res.json({answer:await answerMatchQuestion(question,m,balls)});});
app.post('/api/matches/:id/simulate',auth,admin,async(req,res)=>{const m=await Match.findById(req.params.id);if(!m)return res.status(404).json({error:'Match not found'});m.simulator=true;m.status='live';await m.save();startSimulator(m.id);res.json({status:'simulator_started',matchId:m.id});});
app.post('/api/matches/:id/restart',auth,admin,async(req,res)=>{const {id}=req.params;if(!validId(id))return res.status(400).json({error:'Invalid match id'});const m=await Match.findById(id);if(!m)return res.status(404).json({error:'Match not found'});stopSimulator(id);await Promise.all([Ball.deleteMany({matchId:id}),Prediction.deleteMany({matchId:id}),Chat.deleteMany({matchId:id})]);m.status='live';m.innings=1;m.runs=0;m.wickets=0;m.legalBalls=0;m.overs='0.0';m.runRate=0;m.lastSeq=0;m.currentStriker=DEMO_BATTERS[0];m.currentNonStriker=DEMO_BATTERS[1];m.currentBowler=DEMO_BOWLERS[0];m.nextBatterIndex=2;m.batterStats=initialBatterStats();m.simulator=true;await m.save();io.to(`match:${id}`).emit('match-reset',{match:m.toObject()});startSimulator(id);res.json({status:'restarted',match:m});});
io.on('connection',socket=>{socket.on('join-match',async({matchId,since=0}={})=>{if(!validId(matchId))return;socket.join(`match:${matchId}`);const missing=await Ball.find({matchId,seq:{$gt:Math.max(0,Number(since)||0)}}).sort({seq:1}).lean();socket.emit('replay',{balls:missing});});});
async function simulateBall(matchId){
 const m=await Match.findById(matchId);
 if(!m||m.status!=='live'||!m.simulator||m.wickets>=10){stopSimulator(matchId);return;}
 const striker=m.currentStriker||DEMO_BATTERS[0];
 const nonStriker=m.currentNonStriker||DEMO_BATTERS[1];
 const bowler=m.currentBowler||DEMO_BOWLERS[0];
 const wide=Math.random()<0.055;
 const wicket=!wide&&Math.random()<0.035;
 const legal=!wide;
 const wicketTypes=['bowled','caught','lbw','run out'];
 const batterRuns=wicket?0:(wide?0:[0,1,1,2,3,4,4,6][Math.floor(Math.random()*8)]);
 const extras=wide?1:0;
 const seq=m.lastSeq+1;
 const over=Math.floor(m.legalBalls/6),ballInOver=(m.legalBalls%6)+1;
 const result=wicket?'WICKET':wide?'WIDE':batterRuns===0?'DOT':batterRuns===4?'FOUR':batterRuns===6?'SIX':`${batterRuns} RUN${batterRuns===1?'':'S'}`;
 const b={matchId:m._id,seq,innings:m.innings,over,ballInOver,runs:batterRuns, batterRuns,extras,wicket,wicketType:wicket?wicketTypes[Math.floor(Math.random()*wicketTypes.length)]:'',legal,kind:wide?'wide':'normal',striker,nonStriker,bowler,result};
 m.runs+=batterRuns+extras;
 if(legal){
   const batter=m.batterStats.find(x=>x.name===striker)||m.batterStats.create?.({name:striker})||{name:striker,runs:0,balls:0,isOut:false};
   if(!m.batterStats.some(x=>x.name===striker))m.batterStats.push(batter);
   batter.runs+=batterRuns;batter.balls+=1;
 }
 if(wicket){
   m.wickets++;
   const dismissed=m.batterStats.find(x=>x.name===striker);if(dismissed)dismissed.isOut=true;
   if(m.nextBatterIndex<DEMO_BATTERS.length){m.currentStriker=DEMO_BATTERS[m.nextBatterIndex];m.batterStats.push({name:m.currentStriker,runs:0,balls:0,isOut:false});m.nextBatterIndex++;}
 }
 if(legal)m.legalBalls++;
 m.lastSeq=seq;
 m.overs=`${Math.floor(m.legalBalls/6)}.${m.legalBalls%6}`;
 m.runRate=m.legalBalls?Number((m.runs/(m.legalBalls/6)).toFixed(2)):0;
 // Odd completed runs rotate the strike. At the end of an over, the ends change again.
 if(!wicket&&legal&&batterRuns%2===1)[m.currentStriker,m.currentNonStriker]=[m.currentNonStriker,m.currentStriker];
 if(m.legalBalls>0&&m.legalBalls%6===0){
   [m.currentStriker,m.currentNonStriker]=[m.currentNonStriker,m.currentStriker];
   m.currentBowler=DEMO_BOWLERS[Math.floor(m.legalBalls/6)%DEMO_BOWLERS.length];
 }
 if(m.wickets>=10){m.status='completed';m.simulator=false;}
 const saved=await Ball.create(b);await m.save();
 const payload={...saved.toObject(),score:score(m)};
 io.to(`match:${matchId}`).emit('ball',payload);io.to(`match:${matchId}`).emit('score',score(m));
 ballCommentary(saved,m).then(async commentary=>{await Ball.updateOne({_id:saved._id},{$set:{commentary}});io.to(`match:${matchId}`).emit('commentary',{seq,commentary});}).catch(()=>{});
 if(m.legalBalls>0&&m.legalBalls%6===0){const completedOver=Math.floor(m.legalBalls/6)-1;const preds=await Prediction.find({matchId:m._id,innings:m.innings,over:completedOver});const overBalls=await Ball.find({matchId:m._id,innings:m.innings,over:completedOver});const overRuns=overBalls.reduce((a,x)=>a+x.runs+x.extras,0);const actual=overRuns<=5?'0-5':overRuns<=10?'6-10':'11+';for(const p of preds){p.actualRuns=overRuns;p.points=p.bucket===actual?10:(Math.abs(['0-5','6-10','11+'].indexOf(p.bucket)-['0-5','6-10','11+'].indexOf(actual))===1?3:0);await p.save();}}
 if(m.status==='completed')stopSimulator(matchId);
}
const timers=new Map();function stopSimulator(id){const timer=timers.get(String(id));if(timer)clearInterval(timer);timers.delete(String(id));}function startSimulator(id){const key=String(id);if(timers.has(key))return;const timer=setInterval(()=>simulateBall(key).catch(e=>console.error('simulator',e.message)),3000);timers.set(key,timer);}
async function main(){await mongoose.connect(process.env.MONGO_URI||'mongodb://127.0.0.1:27017/krikbuzz_live');const adminEmail=process.env.ADMIN_EMAIL,adminPassword=process.env.ADMIN_PASSWORD;if(adminEmail&&adminPassword&&!await User.exists({email:adminEmail.toLowerCase()})){await User.create({name:'Krikbuzz Admin',email:adminEmail.toLowerCase(),passwordHash:await bcrypt.hash(adminPassword,12),role:'admin'});console.log('Created admin account from environment');}
 let demo=await Match.findOne({title:'Krikbuzz Live Demo'});if(!demo)demo=await Match.create({title:'Krikbuzz Live Demo',battingTeam:'India Demo XI',bowlingTeam:'Krikbuzz XI',currentStriker:DEMO_BATTERS[0],currentNonStriker:DEMO_BATTERS[1],currentBowler:DEMO_BOWLERS[0],batterStats:initialBatterStats(),simulator:process.env.SIMULATOR_ENABLED!=='false'});
 if(!demo.currentStriker)demo.currentStriker=DEMO_BATTERS[0];if(!demo.currentNonStriker)demo.currentNonStriker=DEMO_BATTERS[1];if(!demo.currentBowler)demo.currentBowler=DEMO_BOWLERS[0];if(!demo.batterStats||demo.batterStats.length===0)demo.batterStats=initialBatterStats();if(!demo.nextBatterIndex)demo.nextBatterIndex=2;await demo.save();
 if(demo.simulator&&demo.wickets<10)startSimulator(demo.id);
 const port=Number(process.env.PORT)||4000;server.listen(port,()=>console.log(`Krikbuzz API running on ${port}; demo match ${demo.id}`));}
main().catch(e=>{console.error(e);process.exit(1)});
