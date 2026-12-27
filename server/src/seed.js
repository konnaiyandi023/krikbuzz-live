import 'dotenv/config'; import mongoose from 'mongoose'; import bcrypt from 'bcryptjs'; import {User,Match} from './models.js';
await mongoose.connect(process.env.MONGO_URI||'mongodb://127.0.0.1:27017/krikbuzz_live');
const email=(process.env.ADMIN_EMAIL||'admin@krikbuzz.local').toLowerCase();const password=process.env.ADMIN_PASSWORD||'ChangeMe123!';
await User.updateOne({email},{$set:{name:'Krikbuzz Admin',passwordHash:await bcrypt.hash(password,12),role:'admin'}},{upsert:true});
const m=await Match.findOneAndUpdate({title:'Krikbuzz Live Demo'},{$setOnInsert:{title:'Krikbuzz Live Demo',simulator:true}},{upsert:true,new:true});console.log(`Admin: ${email}\nDemo match ID: ${m.id}`);await mongoose.disconnect();
