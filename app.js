const $=s=>document.querySelector(s);
const state={config:null,month:new Date(new Date().getFullYear(),new Date().getMonth(),1),area:"principal",serviceId:"",date:"",time:""};
const pad=n=>String(n).padStart(2,"0");
let todayKey="";
const monthNames=["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
async function api(url,options={}) {
  const response=await fetch(url,{headers:{"Content-Type":"application/json",...(options.headers||{})},...options});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||"Ocurrió un error.");
  return data;
}
function currentService(){return state.config.services.find(s=>s.id===state.serviceId);}
function renderServices(){
  const select=$("#service");select.innerHTML='<option value="">Selecciona un servicio</option>';
  state.config.services.filter(s=>s.area===state.area).forEach(s=>{
    const o=document.createElement("option");o.value=s.id;o.textContent=`${s.name} · ${s.minutes} min`;select.append(o);
  });
}
function renderCalendar(){
  const y=state.month.getFullYear(),m=state.month.getMonth();
  $("#monthLabel").textContent=`${monthNames[m]} ${y}`;
  const first=(new Date(y,m,1).getDay()+6)%7,days=new Date(y,m+1,0).getDate(),cal=$("#calendar");cal.innerHTML="";
  for(let i=0;i<first;i++)cal.append(document.createElement("span"));
  for(let day=1;day<=days;day++){
    const date=`${y}-${pad(m+1)}-${pad(day)}`,d=new Date(y,m,day),btn=document.createElement("button");
    btn.type="button";btn.className="day";btn.textContent=day;
    const weekday=(d.getDay()+6)%7;
    btn.disabled=date<todayKey||d.getDay()===0;
    if(date===todayKey)btn.classList.add("today");if(date===state.date)btn.classList.add("selected");
    btn.addEventListener("click",()=>selectDate(date));cal.append(btn);
  }
  $("#prevMonth").disabled=y===Number(todayKey.slice(0,4))&&m===Number(todayKey.slice(5,7))-1;
}
function updateSummary(){
  const service=currentService();
  $("#summary").textContent=state.date&&state.time&&service
    ?`${service.name} · ${service.minutes} minutos · ${state.date} · ${state.time} · ${state.area==="makeup"?"Solicitud pendiente de confirmación":"Agenda principal"}`
    :"Selecciona área, servicio, fecha y hora para continuar.";
  $("#submitBooking").disabled=!(state.date&&state.time&&service);
}
async function selectDate(date){
  state.date=date;state.time="";renderCalendar();
  const d=new Date(`${date}T12:00:00`);
  $("#selectedDateLabel").textContent=d.toLocaleDateString("es",{weekday:"long",day:"numeric",month:"long"});
  if(state.area==="makeup"){
    $("#slots").innerHTML='<p class="empty">La maquillista trabaja solo con cita previa. Escribe tu hora preferida en el campo de solicitud y la administradora confirmará disponibilidad.</p>';
    $("#preferredTimeWrap").hidden=false;updateSummary();return;
  }
  $("#preferredTimeWrap").hidden=true;
  if(!state.serviceId){$("#slots").innerHTML='<p class="empty">Selecciona primero un servicio.</p>';return;}
  $("#slots").innerHTML='<p class="empty">Consultando horarios…</p>';
  try{
    const data=await api(`/api/availability?date=${date}&area=${state.area}&serviceId=${state.serviceId}`);
    $("#slots").innerHTML="";
    if(data.closed||!data.slots.length){$("#slots").innerHTML='<p class="empty">No hay atención este día o no hay horarios disponibles.</p>';return;}
    data.slots.forEach(slot=>{
      const b=document.createElement("button");b.type="button";b.className="slot";b.textContent=slot.time;b.disabled=!slot.available;
      b.addEventListener("click",()=>{state.time=slot.time;document.querySelectorAll(".slot").forEach(x=>x.classList.remove("selected"));b.classList.add("selected");updateSummary();});
      $("#slots").append(b);
    });
  }catch(e){$("#slots").textContent=e.message;}
}
function resetSelection(){
  state.date="";state.time="";$("#selectedDateLabel").textContent="Selecciona una fecha";
  $("#slots").innerHTML='<p class="empty">Selecciona una fecha para consultar disponibilidad.</p>';
  $("#preferredTimeWrap").hidden=state.area!=="makeup";renderCalendar();updateSummary();
}
async function boot(){
  try{
    state.config=await api("/api/config");todayKey=state.config.today;
    $("#location").textContent=state.config.location;
    state.config.areas.forEach(a=>{const b=document.createElement("button");b.className="area-card";b.type="button";b.innerHTML=`<strong>${a.name}</strong><small>${a.description}</small>`;b.dataset.area=a.id;b.addEventListener("click",()=>{state.area=a.id;document.querySelectorAll(".area-card").forEach(x=>x.classList.toggle("active",x.dataset.area===state.area));state.serviceId="";renderServices();resetSelection();});$("#areas").append(b);});
    $("#areas .area-card").classList.add("active");renderServices();renderCalendar();
    $("#preferredTimeWrap").hidden=true;
  }catch(e){$("#slots").textContent=e.message;}
}
$("#service").addEventListener("change",()=>{state.serviceId=$("#service").value;resetSelection();});
$("#prevMonth").addEventListener("click",()=>{state.month=new Date(state.month.getFullYear(),state.month.getMonth()-1,1);renderCalendar();});
$("#nextMonth").addEventListener("click",()=>{state.month=new Date(state.month.getFullYear(),state.month.getMonth()+1,1);renderCalendar();});
$("#bookingForm").addEventListener("submit",async e=>{
  e.preventDefault();const payload=Object.fromEntries(new FormData(e.currentTarget).entries());
  payload.serviceId=state.serviceId;payload.date=state.date;
  payload.time=state.area==="makeup"?payload.preferredTime:state.time;
  if(state.area==="makeup"&&!payload.time){$("#bookingMessage").textContent="Escribe tu hora preferida.";return;}
  $("#submitBooking").disabled=true;$("#bookingMessage").textContent="Enviando solicitud…";
  try{
    const result=await api("/api/bookings",{method:"POST",body:JSON.stringify(payload)});
    $("#bookingMessage").textContent=result.message;
    e.currentTarget.reset();state.date="";state.time="";resetSelection();
  }catch(err){$("#bookingMessage").textContent=err.message;updateSummary();}
});
$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();const password=new FormData(e.currentTarget).get("password");
  try{await api("/api/admin/login",{method:"POST",body:JSON.stringify({password})});$("#loginMessage").textContent="Sesión iniciada.";$("#loginForm").hidden=true;$("#adminPanel").hidden=false;loadBookings();}
  catch(err){$("#loginMessage").textContent=err.message;}
});
async function loadBookings(){
  try{
    const data=await api("/api/admin/bookings"),list=$("#bookingList");list.innerHTML="";
    if(!data.bookings.length){list.textContent="Todavía no hay reservas.";return;}
    data.bookings.forEach(b=>{
      const row=document.createElement("div");row.className="booking-row";
      const info=document.createElement("div"),title=document.createElement("strong"),details=document.createElement("small");
      title.textContent=`${b.date} · ${b.time} — ${b.name}`;
      const staff=b.staff_id==="makeup"?"Maquillaje":"Cabello y uñas";
      details.textContent=`${staff} · ${b.service} (${b.duration_minutes} min) · ${b.phone}${b.notes?` · ${b.notes}`:""} · ${b.status==="pending"?"Pendiente":b.status==="confirmed"?"Confirmada":"Cancelada"}`;
      info.append(title,details);row.append(info);
      if(b.status!=="cancelled"){
        const actions=document.createElement("div");actions.className="admin-actions";
        if(b.status==="pending"){const ok=document.createElement("button");ok.className="confirm-btn";ok.textContent="Confirmar";ok.onclick=()=>updateBooking(b.id,"confirmed");actions.append(ok);}
        const cancel=document.createElement("button");cancel.className="cancel-btn";cancel.textContent="Cancelar";cancel.onclick=()=>updateBooking(b.id,"cancelled");actions.append(cancel);row.append(actions);
      }
      list.append(row);
    });
  }catch(e){$("#loginMessage").textContent=e.message;$("#adminPanel").hidden=true;$("#loginForm").hidden=false;}
}
async function updateBooking(id,status){try{await api(`/api/admin/bookings/${id}/status`,{method:"PATCH",body:JSON.stringify({status})});loadBookings();}catch(e){alert(e.message);}}
$("#logoutBtn").addEventListener("click",async()=>{try{await api("/api/admin/logout",{method:"POST"});}catch{}$("#adminPanel").hidden=true;$("#loginForm").hidden=false;$("#loginForm").reset();});
api("/api/admin/me").then(()=>{$("#loginForm").hidden=true;$("#adminPanel").hidden=false;loadBookings();}).catch(()=>{});
boot();
