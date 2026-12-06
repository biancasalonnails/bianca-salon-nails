require("dotenv").config();
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes("localhost")
    ? { rejectUnauthorized: false } : false
});
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH;
const BUSINESS_TIMEZONE = process.env.BUSINESS_TIMEZONE || "America/Managua";

// Personaliza estos horarios cuando confirmes los días y horas reales del salón.
// Formato: 0=domingo, 1=lunes ... 6=sábado. La maquillista trabaja solo bajo solicitud.
const STAFF = {
  principal: { label: "Cabello y uñas", days: [1,2,3,4,5,6], open: "09:00", close: "18:00" },
  makeup: { label: "Maquillaje", days: [1,2,3,4,5,6], open: "09:00", close: "18:00", byRequest: true }
};
const SERVICES = [
  { id:"manicura", area:"principal", name:"Manicura", minutes:45 },
  { id:"pedicura", area:"principal", name:"Pedicura", minutes:60 },
  { id:"acrilicas", area:"principal", name:"Uñas acrílicas", minutes:120 },
  { id:"gel", area:"principal", name:"Gel / semipermanente", minutes:60 },
  { id:"retiro", area:"principal", name:"Retiro de producto", minutes:30 },
  { id:"diseno", area:"principal", name:"Diseño de uñas", minutes:30 },
  { id:"corte", area:"principal", name:"Corte de cabello", minutes:45 },
  { id:"cepillado", area:"principal", name:"Cepillado y secado", minutes:60 },
  { id:"planchado", area:"principal", name:"Planchado", minutes:45 },
  { id:"peinado", area:"principal", name:"Ondas y peinados", minutes:60 },
  { id:"tinte", area:"principal", name:"Tinte y coloración", minutes:180 },
  { id:"tratamiento", area:"principal", name:"Tratamiento capilar", minutes:90 },
  { id:"keratina", area:"principal", name:"Keratina", minutes:180 },
  { id:"maquillaje-social", area:"makeup", name:"Maquillaje social", minutes:90 },
  { id:"maquillaje-evento", area:"makeup", name:"Maquillaje para eventos", minutes:120 },
  { id:"maquillaje-especial", area:"makeup", name:"Maquillaje para ocasión especial", minutes:120 }
];

if (!process.env.DATABASE_URL || !JWT_SECRET || !ADMIN_PASSWORD_HASH) {
  console.error("Faltan DATABASE_URL, JWT_SECRET o ADMIN_PASSWORD_HASH.");
  process.exit(1);
}
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));

function businessToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIMEZONE, year:"numeric", month:"2-digit", day:"2-digit"
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(p => [p.type,p.value]));
  return `${v.year}-${v.month}-${v.day}`;
}
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || "")) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10) === s;
}
function minutes(t) { const [h,m]=t.split(":").map(Number); return h*60+m; }
function hm(n) { return `${String(Math.floor(n/60)).padStart(2,"0")}:${String(n%60).padStart(2,"0")}`; }
function auth(req,res,next) {
  try {
    const token=req.cookies.admin_token;
    if(!token) throw new Error("no token");
    req.admin=jwt.verify(token,JWT_SECRET); next();
  } catch { res.clearCookie("admin_token"); res.status(401).json({error:"Inicia sesión para continuar."}); }
}
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id BIGSERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      service TEXT NOT NULL,
      service_id TEXT NOT NULL DEFAULT '',
      staff_id TEXT NOT NULL DEFAULT 'principal',
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      appointment_date DATE NOT NULL,
      appointment_time TIME NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed'
        CHECK (status IN ('pending','confirmed','cancelled')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS service_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS staff_id TEXT NOT NULL DEFAULT 'principal';
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 60;
    ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_appointment_date_appointment_time_key;
    CREATE INDEX IF NOT EXISTS bookings_date_staff_idx ON bookings(appointment_date, staff_id, status);
  `);
}
app.get("/api/config",(req,res)=>res.json({
  businessName:"Bianca Salon Nails",
  location:"Del cuerpo de bomberos, dos cuadras al norte y media al oeste",
  today:businessToday(),
  areas:[
    {id:"principal",name:"Cabello y uñas",description:"Agenda de la trabajadora principal"},
    {id:"makeup",name:"Maquillaje",description:"Solicita tu cita; la maquillista confirmará disponibilidad"}
  ],
  services:SERVICES.map(({id,area,name,minutes})=>({id,area,name,minutes})),
  schedules:STAFF
}));
app.get("/api/availability",async(req,res)=>{
  const {date,area,serviceId}=req.query;
  if(!validDate(date)) return res.status(400).json({error:"Fecha no válida."});
  const service=SERVICES.find(s=>s.id===serviceId && s.area===area);
  const staff=STAFF[area];
  if(!service||!staff) return res.status(400).json({error:"Servicio no válido."});
  if(area==="makeup") return res.json({byRequest:true,slots:[]});
  const weekday=new Date(`${date}T12:00:00Z`).getUTCDay();
  if(!staff.days.includes(weekday)) return res.json({slots:[],closed:true});
  try {
    const result=await pool.query(
      `SELECT to_char(appointment_time,'HH24:MI') AS time,duration_minutes
       FROM bookings WHERE appointment_date=$1 AND staff_id=$2 AND status IN ('pending','confirmed')`,
      [date,area]
    );
    const occupied=result.rows.map(r=>({start:minutes(r.time),end:minutes(r.time)+r.duration_minutes}));
    const start=minutes(staff.open), close=minutes(staff.close), slots=[];
    for(let t=start;t+service.minutes<=close;t+=30) {
      const available=!occupied.some(o=>t<o.end && t+service.minutes>o.start);
      slots.push({time:hm(t),available});
    }
    res.json({slots,closed:false,duration:service.minutes});
  } catch(e) { console.error(e); res.status(500).json({error:"No se pudo consultar disponibilidad."}); }
});
app.post("/api/bookings",async(req,res)=>{
  const {name,phone,serviceId,date,time,notes=""}=req.body||{};
  const service=SERVICES.find(s=>s.id===serviceId);
  if(!name?.trim()||!phone?.trim()||!service||!validDate(date)||!/^([01]\d|2[0-3]):(00|30)$/.test(time||""))
    return res.status(400).json({error:"Completa tus datos y selecciona un servicio, fecha y hora válidos."});
  const staff=STAFF[service.area];
  const weekday=new Date(`${date}T12:00:00Z`).getUTCDay();
  if(!staff.days.includes(weekday)) return res.status(400).json({error:"El salón no atiende ese día."});
  if(date<businessToday()) return res.status(400).json({error:"No puedes reservar una fecha pasada."});
  const start=minutes(time), end=start+service.minutes;
  if(service.area==="principal" && (start<minutes(staff.open)||end>minutes(staff.close)))
    return res.status(400).json({error:"Ese horario está fuera de atención."});
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    // Serializa las altas por trabajadora y fecha para evitar reservas cruzadas simultáneas.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`${service.area}:${date}`]);
    const overlaps=await client.query(
      `SELECT id FROM bookings
       WHERE appointment_date=$1 AND staff_id=$2 AND status IN ('pending','confirmed')
       AND appointment_time < $3::time + ($4 || ' minutes')::interval
       AND appointment_time + (duration_minutes || ' minutes')::interval > $3::time
       LIMIT 1`,
      [date,service.area,time,String(service.minutes)]
    );
    if(overlaps.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({error:"Ese horario ya no está disponible. Elige otro."});
    }
    const status=service.area==="makeup"?"pending":"confirmed";
    const result=await client.query(
      `INSERT INTO bookings(customer_name,phone,service,service_id,staff_id,duration_minutes,appointment_date,appointment_time,notes,status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id,customer_name,phone,service,staff_id,duration_minutes,
       to_char(appointment_date,'YYYY-MM-DD') AS date,to_char(appointment_time,'HH24:MI') AS time,status`,
      [name.trim().slice(0,100),phone.trim().slice(0,40),service.name,service.id,service.area,service.minutes,date,time,String(notes).slice(0,500),status]
    );
    await client.query("COMMIT");
    res.status(201).json({
      message:status==="pending"?"Tu solicitud de maquillaje fue recibida. La maquillista debe confirmar la cita.":"¡Tu cita quedó reservada!",
      booking:result.rows[0]
    });
  } catch(e) {
    await client.query("ROLLBACK"); console.error(e); res.status(500).json({error:"No se pudo guardar la reserva."});
  } finally { client.release(); }
});
app.post("/api/admin/login",async(req,res)=>{
  try {
    if(!await bcrypt.compare(String(req.body?.password||""),ADMIN_PASSWORD_HASH))
      return res.status(401).json({error:"Contraseña incorrecta."});
    const token=jwt.sign({role:"admin"},JWT_SECRET,{expiresIn:"8h"});
    res.cookie("admin_token",token,{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",maxAge:8*60*60*1000});
    res.json({message:"Sesión iniciada."});
  } catch(e) { console.error(e); res.status(500).json({error:"No se pudo iniciar sesión."}); }
});
app.post("/api/admin/logout",auth,(req,res)=>{res.clearCookie("admin_token");res.json({message:"Sesión cerrada."});});
app.get("/api/admin/me",auth,(req,res)=>res.json({authenticated:true}));
app.get("/api/admin/bookings",auth,async(req,res)=>{
  try {
    const {rows}=await pool.query(
      `SELECT id,customer_name AS name,phone,service,staff_id,duration_minutes,
       to_char(appointment_date,'YYYY-MM-DD') AS date,to_char(appointment_time,'HH24:MI') AS time,
       notes,status FROM bookings ORDER BY appointment_date DESC,appointment_time DESC LIMIT 500`);
    res.json({bookings:rows});
  } catch(e) {console.error(e);res.status(500).json({error:"No se pudieron cargar las reservas."});}
});
app.patch("/api/admin/bookings/:id/status",auth,async(req,res)=>{
  const status=req.body?.status;
  if(!["confirmed","cancelled"].includes(status)) return res.status(400).json({error:"Estado no válido."});
  try {
    const {rows}=await pool.query(
      `UPDATE bookings SET status=$1 WHERE id=$2 AND status<>'cancelled' RETURNING id`,[status,req.params.id]);
    if(!rows.length)return res.status(404).json({error:"No se encontró la reserva."});
    res.json({message:status==="confirmed"?"Solicitud confirmada.":"Reserva cancelada."});
  } catch(e) {console.error(e);res.status(500).json({error:"No se pudo actualizar la reserva."});}
});
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
initDb().then(()=>app.listen(PORT,"0.0.0.0",()=>console.log(`Bianca Salon Nails en puerto ${PORT}`)))
.catch(e=>{console.error(e);process.exit(1);});
