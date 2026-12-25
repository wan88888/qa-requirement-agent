import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from './review.js';

export async function evidenceRoute({req,res,json,store,directory,run,id,operator,unlocked}) {
  const folder=join(directory,'evidence',run.id);
  if(req.method==='GET' && run.evidenceFiles?.some(f=>f.id===id)) {
    const bytes=await readFile(join(folder,id+'.png'));
    res.writeHead(200,{'Content-Type':'image/png'});
    return res.end(bytes);
  }
  if(req.method!=='POST'||!run.cases.some(c=>c.id===id))throw new AppError('未找到证据。',404);
  if(!/^image\/(png|jpeg|webp)$/.test(req.headers['content-type']))throw new AppError('支持 PNG、JPEG 或 WebP。',415);
  const chunks=[];let size=0;
  for await(const chunk of req) {
    size+=chunk.length;
    if(size>6*1024*1024)throw new AppError('每张图片限 6 MB。',413);
    chunks.push(chunk);
  }
  let data;
  try {
    const image=sharp(Buffer.concat(chunks),{limitInputPixels:24000000});
    if(!['png','jpeg','webp'].includes((await image.metadata()).format))throw Error();
    data=await image.rotate().resize({width:2400,height:4000,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  } catch {throw new AppError('图片无效或分辨率过高。');}
  const file={id:randomUUID(),caseId:id,time:new Date().toISOString(),operator};
  await mkdir(folder,{recursive:true,mode:0o700});
  const path=join(folder,file.id+'.png');
  await writeFile(path,data,{flag:'wx',mode:0o600});
  try {
    unlocked(run.id);
    const current=store.entity(run.id);
    (current.evidenceFiles??=[]).push(file);
    store.saveEntity(current);
  } catch (error) {
    await unlink(path).catch(()=>{});
    throw error;
  }
  return json(201,file);
}
