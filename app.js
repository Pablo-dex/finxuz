const SUPABASE_URL = 'https://abshdbxdbpbhlyjlxmeh.supabase.co';
    const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFic2hkYnhkYnBiaGx5amx4bWVoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2OTkyNjAsImV4cCI6MjExMjI3NTI2MH0.PvS2bx4aVHO-_lNg_Qxy9LN7SOXH8ni3PT9ln9uzBt8';    const sb = window.supabase?.createClient(SUPABASE_URL, SUPABASE_KEY);

    const STORAGE_KEY = 'finxuz_v2';
    const QUEUE_KEY = 'finxuz_sync_queue_v1';
    const CINCO_ANOS_MS = 1825 * 24 * 60 * 60 * 1000;

    const DATOS_INICIALES = {
      tema: 'dark',
      bancoGeneral: 0,
      colchon: 0,
      topeGustosSemanal: 500,
      metaIngresoSemanal: 3000,
      semanaActualKey: null,
      activo: true,
      suscripcionVenceEn: '2099-12-31',
      planNombre: 'Finxuz Personal',
      movimientos: [],
      historialSemanas: [],
      deudas: [],
      metas: []
    };

    let state = structuredClone(DATOS_INICIALES);
    let currentUser = null;
    let tipoActual = 'ingreso';
    let tabActual = 'movimientos';
    let pantallaActual = 'inicio';
    let gastoPendienteColchon = null;
    let toastTimer = null;
    let filtroHistMes = 'todos';
    let filtroHistSemana = 'todas';
    let procesandoCola = false;


    let ready=false, dirty=false, revision=null, seq=0, inFlight=null, conflict=false, loading=false;
    const storageKey=()=>`${STORAGE_KEY}_${currentUser?.id}`;
    function saveLocal(){
      if(!currentUser)return;
      try{localStorage.setItem(storageKey(),JSON.stringify({uid:currentUser.id,state,revision,dirty,seq,inFlight}));}
      catch(e){console.error(e);mostrarAviso('No hay espacio local. Exporta un respaldo antes de cerrar.');throw e;}
    }
    let lastId=0;function nextId(){lastId=Math.max(Date.now(),lastId+1);return lastId;}
    function money(n){return Math.round((Number(n)+Number.EPSILON)*100)/100;}
    function validAmount(n,zero=false){return Number.isFinite(n)&&n<1e9&&(zero?n>=0:n>0)&&Math.abs(n-money(n))<1e-7;}
    function escapeHTML(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
    function validateState(input){
      if(!input||typeof input!=='object')throw Error('Respaldo inválido');
      const s={...structuredClone(DATOS_INICIALES),...structuredClone(input)};
      for(const k of ['bancoGeneral','colchon','topeGustosSemanal','metaIngresoSemanal']) if(!validAmount(s[k],true))throw Error('Saldo o límite inválido: '+k);
      if(s.metaIngresoSemanal<=0)throw Error('Meta inválida');
      const idOk=x=>Number.isSafeInteger(x)&&x>0;const dateOk=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x));
      function list(a,check){if(!Array.isArray(a)||a.some(x=>!x||!idOk(x.id)||!check(x))||new Set(a.map(x=>x.id)).size!==a.length)throw Error('Registros inválidos');}
      const mov=m=>['ingreso','gasto','transferencia','ajuste'].includes(m.tipo)&&validAmount(m.monto,true)&&(!m.usadoColchon||validAmount(m.usadoColchon,true))&&(!m.metaIdAsociada||idOk(m.metaIdAsociada))&&(!m.deudaIdAsociada||idOk(m.deudaIdAsociada));
      list(s.movimientos,mov);list(s.deudas,d=>validAmount(d.monto)&&typeof d.nombre==='string');list(s.metas,m=>validAmount(m.actual,true)&&validAmount(m.objetivo)&&typeof m.nombre==='string');list(s.historialSemanas,h=>{list(h.movimientos||[],mov);return dateOk(h.semanaKey)&&Number.isFinite(h.ingresos)&&Number.isFinite(h.gastos);});
      if(s.semanaActualKey&&!dateOk(s.semanaActualKey))throw Error('Semana inválida');
      s.tema=s.tema==='light'?'light':'dark';s.planNombre='Finxuz Personal';s.activo=true;s.suscripcionVenceEn='';
      return s;
    }
    function showApp(){document.getElementById('pantalla-auth').classList.add('hidden');document.getElementById('pantalla-suscripcion').classList.add('hidden');document.getElementById('app-autenticada').classList.remove('hidden');aplicarTema();cambiarTab(tabActual);render();}
    async function importarVersionAnterior(){
      const uid=currentUser.id; const lunesActual=obtenerLunesKey();
      async function rows(table,order='id'){let all=[];for(let i=0;;i+=500){const {data,error}=await sb.from(table).select('*').eq('user_id',uid).order(order).range(i,i+499);if(error)throw error;all.push(...data);if(data.length<500)return all;}}
      const {data:configRow,error}=await sb.from('finxuz_config').select('*').eq('user_id',uid).maybeSingle();if(error)throw error;
      const [pagos,cajitas,movs,hist]=await Promise.all([rows('pagos_mes'),rows('cajitas'),rows('movimientos'),rows('semanas_archivo')]);
        const semanaActivaKey = configRow?.semana_actual_key || lunesActual;

        const imported = {
          tema: configRow?.tema || 'dark',
          bancoGeneral: Number(configRow?.banco_general ?? 0),
          colchon: Number(configRow?.colchon ?? 0),
          topeGustosSemanal: Number(configRow?.tope_gustos_semanal ?? 500),
          metaIngresoSemanal: Number(configRow?.meta_ingreso_semanal ?? 3000),
          semanaActualKey: semanaActivaKey,
          activo: configRow?.activo !== false,
          suscripcionVenceEn: configRow?.suscripcion_vence_en || '2099-12-31',
          planNombre: configRow?.plan_nombre || 'Finxuz Personal',
          deudas: (pagos || []).map(p => ({
            id: p.id,
            nombre: p.nombre,
            monto: Number(p.monto),
            pagado: Boolean(p.pagado)
          })),
          metas: (cajitas || []).map(c => ({
            id: c.id,
            nombre: c.nombre,
            nota: c.nota || '',
            actual: Number(c.actual),
            objetivo: Number(c.objetivo),
            aportes: []
          })),
          movimientos: (movs || [])
            .filter(m => m.semana_key === semanaActivaKey)
            .map(m => ({
              id: m.id,
              tipo: m.tipo,
              direccion: m.direccion,
              monto: Number(m.monto),
              rubro: m.rubro,
              etiquetaRubro: m.etiqueta_rubro,
              deudaIdAsociada: m.pago_mes_id,
              metaIdAsociada: m.cajita_id,
              usadoColchon: Number(m.usado_colchon || 0),
              nota: m.nota,
              fecha: m.fecha_etiqueta || ''
            })),
          historialSemanas: (hist || []).map(h => ({
            id: h.id,
            semanaKey: h.semana_key,
            etiqueta: h.etiqueta,
            ingresos: Number(h.ingresos || 0),
            gastos: Number(h.gastos || 0),
            movimientos: Array.isArray(h.movimientos_json) ? h.movimientos_json : [],
            timestampCierre: h.cerrado_en ? new Date(h.cerrado_en).getTime() : Date.now()
          }))
        };


      imported.movimientos.sort((a,b)=>b.id-a.id);imported.historialSemanas.sort((a,b)=>b.semanaKey.localeCompare(a.semanaKey));
      // Preserve unarchived old weeks, without duplicating archived records.
      const known=new Set(imported.historialSemanas.map(h=>h.semanaKey));known.add(imported.semanaActualKey);
      for(const k of new Set(movs.map(m=>m.semana_key))){if(!k||known.has(k))continue;const items=movs.filter(m=>m.semana_key===k).map(m=>({id:m.id,tipo:m.tipo,direccion:m.direccion,monto:Number(m.monto),rubro:m.rubro,etiquetaRubro:m.etiqueta_rubro,deudaIdAsociada:m.pago_mes_id,metaIdAsociada:m.cajita_id,usadoColchon:Number(m.usado_colchon||0),nota:m.nota,fecha:m.fecha_etiqueta||''}));const h={id:nextId(),semanaKey:k,etiqueta:formatearRangoSemana(k),movimientos:items,timestampCierre:new Date(k+'T23:59:59').getTime()+6*86400000};recalcularTotalesSemana(h);imported.historialSemanas.push(h);}
      imported.historialSemanas.sort((a,b)=>b.semanaKey.localeCompare(a.semanaKey));
      for(const h of imported.historialSemanas)if(h.movimientos?.length)recalcularTotalesSemana(h);
      imported.mesPagos=formatearFechaLocalISO(new Date()).slice(0,7);return validateState(imported);
    }
    async function asegurarPeriodo(){
      if(!ready)return;let change=false;const week=obtenerLunesKey(),month=formatearFechaLocalISO(new Date()).slice(0,7);
      if(!state.semanaActualKey){state.semanaActualKey=week;change=true;}
      if(state.semanaActualKey<week){const h={id:nextId(),semanaKey:state.semanaActualKey,etiqueta:formatearRangoSemana(state.semanaActualKey),movimientos:structuredClone(state.movimientos),timestampCierre:Date.now()};recalcularTotalesSemana(h);if(!state.historialSemanas.some(x=>x.semanaKey===h.semanaKey))state.historialSemanas.unshift(h);state.movimientos=[];state.semanaActualKey=week;change=true;}
      if(!state.mesPagos){state.mesPagos=month;change=true;}
      if(state.mesPagos<month){for(const d of state.deudas){d.pagado=false;d.movimientoId=null;}state.mesPagos=month;change=true;}
      if(change){await sincronizarConfigSupabase();render();}
    }
    function addMovement(m){state.movimientos.unshift({id:nextId(),fecha:new Date().toLocaleString('es-MX',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),...m});}
    async function commit(message){await sincronizarConfigSupabase();render();mostrarAviso(message+' · guardado local');}

    function mostrarAviso(texto) {
      const el = document.getElementById('toast-aviso');
      el.textContent = texto;
      el.classList.remove('hidden');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
    }

    function obtenerColaOffline() { return dirty ? [1] : []; }

    function guardarColaOffline() {}

    function encolarOperacion() { throw new Error("Operación antigua no soportada"); }

    function actualizarBadgeSync(forced) {
      const text = forced || (conflict ? 'Conflicto' : procesandoCola ? 'Sincronizando' : !navigator.onLine ? (dirty ? 'Offline · pendiente' : 'Offline') : dirty ? 'Pendiente' : revision === null ? 'Sin verificar' : 'Nube OK');
      document.getElementById('estado-sync').textContent=text;
      document.getElementById('drawer-cola-badge').textContent=text;
    }

    function verificarSuscripcionVigente(cfg) {
      const activo = cfg?.activo !== false;
      const vence = cfg?.suscripcion_vence_en || '2099-12-31';
      const hoyISO = formatearFechaLocalISO(new Date());
      return activo && vence >= hoyISO;
    }

    function abrirConfirmacion(subtitulo, titulo, mensaje, onConfirm) {
      document.getElementById('confirm-subtitulo').textContent = subtitulo;
      document.getElementById('confirm-titulo').textContent = titulo;
      document.getElementById('confirm-mensaje').textContent = mensaje;
      const btn = document.getElementById('confirm-btn-ok');
      btn.onclick = () => {
        cerrarModal('modal-confirmar');
        onConfirm();
      };
      document.getElementById('modal-confirmar').classList.remove('hidden');
    }

    function formatearFechaLocalISO(d) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    function obtenerLunesKey(fecha = new Date()) {
      const d = new Date(fecha);
      d.setHours(0, 0, 0, 0);
      const dia = d.getDay();
      const diff = (dia === 0 ? -6 : 1 - dia);
      d.setDate(d.getDate() + diff);
      return formatearFechaLocalISO(d);
    }

    function formatearRangoSemana(lunesKey) {
      const [y, m, day] = String(lunesKey || formatearFechaLocalISO(new Date())).split('-').map(Number);
      const inicio = new Date(y, m - 1, day, 0, 0, 0);
      const fin = new Date(inicio);
      fin.setDate(inicio.getDate() + 6);
      const opts = { day: 'numeric', month: 'short' };
      return `${inicio.toLocaleDateString('es-MX', opts)} – ${fin.toLocaleDateString('es-MX', opts)}`;
    }

    function formatearMontoConSigno(monto, signo) {
      const val = Math.abs(Number(monto) || 0);
      if (val === 0) return '$0';
      return `${signo}$${val.toLocaleString('es-MX')}`;
    }

    function purgarHistorico5Anos() {
      const limiteMs = Date.now() - CINCO_ANOS_MS;
      state.historialSemanas = state.historialSemanas.filter(s => (s.timestampCierre || Date.now()) >= limiteMs);
    }

    // --- PROCESADOR DE COLA OFFLINE ---
    async function procesarColaOffline(manual=false) {
      if (!currentUser || !ready || procesandoCola || conflict || !navigator.onLine) return;
      if(inFlight){await cargarDesdeSupabase();return;}
      if (!dirty) { if(manual) await cargarDesdeSupabase(); return; }
      procesandoCola=true; actualizarBadgeSync();
      const uid=currentUser.id, key=storageKey(), expected=revision, token=crypto.randomUUID(), sent=structuredClone(state), sentSeq=seq;
      try {
        // Persist the exact request before sending; a lost response can be reconciled by token.
        inFlight={token, expected, sent, sentSeq}; saveLocal();
        const {data,error}=await sb.rpc('finxuz_save_v2',{p_expected:expected,p_token:token,p_payload:sent});
        if(error) throw error;
        if(currentUser?.id!==uid) return;
        if(!data?.ok){ conflict=true; mostrarAviso('Conflicto: exporta tu respaldo antes de resolver.'); return; }
        revision=data.revision; inFlight=null; dirty=seq!==sentSeq; saveLocal();
        if(manual && !dirty) mostrarAviso('Cambios sincronizados');
      } catch(e){ console.error(e); mostrarAviso('Guardado local; sincronización pendiente.'); }
      finally { if(currentUser?.id===uid){procesandoCola=false;actualizarBadgeSync();} }
    }

    // --- AUTENTICACIÓN Y CARGA HÍBRIDA ---
    async function iniciarSesionSupabase() {
      if(!sb)return mostrarAviso("Conecta internet y vuelve a abrir Finxuz");
      const email = document.getElementById('auth-email').value.trim();
      const password = document.getElementById('auth-password').value;
      const errEl = document.getElementById('auth-error');
      const btn = document.getElementById('btn-login');

      errEl.classList.add('hidden');
      if (!email || !password) {
        errEl.textContent = 'Ingresa tu correo y contraseña.';
        errEl.classList.remove('hidden');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Conectando...';
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      btn.disabled = false;
      btn.textContent = 'Entrar a mi cuenta';

      if (error) {
        errEl.textContent = error.message || 'No se pudo iniciar sesión.';
        errEl.classList.remove('hidden');
        return;
      }

      currentUser = data.user;
      await cargarDesdeSupabase();
    }

    async function cerrarSesionSupabase(){
      if(procesandoCola||loading) return mostrarAviso('Espera a que termine la sincronización.');
      if(dirty && !confirm('Hay cambios locales pendientes. Se conservarán en este dispositivo para tu cuenta. ¿Cerrar sesión?'))return;
      const {error}=await sb.auth.signOut({scope:'local'});if(error)return mostrarAviso('No se pudo cerrar sesión.');
      currentUser=null;ready=false;dirty=false;revision=null;inFlight=null;conflict=false;state=structuredClone(DATOS_INICIALES);seq=0;
      cerrarDrawer();document.querySelectorAll('.modal-overlay').forEach(x=>x.classList.add('hidden'));document.getElementById('app-autenticada').classList.add('hidden');document.getElementById('pantalla-auth').classList.remove('hidden');document.getElementById('auth-password').value='';actualizarBadgeSync('Desconectado');
    }

    function cargarCacheLocalSiOffline() {
      if(!currentUser) return false;
      try { const raw=JSON.parse(localStorage.getItem(storageKey())||'null'); if(!raw||raw.uid!==currentUser.id) return false;
        state=validateState(raw.state); revision=raw.revision; dirty=Boolean(raw.dirty); seq=raw.seq||0; inFlight=raw.inFlight||null; ready=true; showApp(); return true;
      }catch(e){console.error(e);return false;}
    }

    function mostrarBloqueoSuscripcion() {
      document.getElementById('pantalla-auth').classList.add('hidden');
      document.getElementById('app-autenticada').classList.add('hidden');
      document.getElementById('sub-plan-nombre').textContent = state.planNombre || 'Finxuz Pro ($50/mes)';
      document.getElementById('sub-fecha-corte').textContent = state.suscripcionVenceEn || 'Sin fecha';
      document.getElementById('pantalla-suscripcion').classList.remove('hidden');
    }

    async function cargarDesdeSupabase() {
      if(!currentUser||loading||procesandoCola) return;
      loading=true; let fetched=false; actualizarBadgeSync('Conectando');
      try {
        if(!ready) cargarCacheLocalSiOffline();
        if(!navigator.onLine){if(!ready) throw Error('Primero inicia sesión con internet');return;}
        const {data:row,error}=await sb.from('finxuz_state_v2').select('payload,revision,last_token').eq('user_id',currentUser.id).maybeSingle(); if(error) throw error;
        if(row){
          if(inFlight && row.last_token===inFlight.token){revision=row.revision;dirty=seq!==inFlight.sentSeq;inFlight=null;saveLocal();}
          if(dirty && revision!==row.revision){conflict=true;mostrarAviso('Hay cambios en otro dispositivo. Exporta tu respaldo local.');}
          else if(!dirty){state=validateState(row.payload);revision=row.revision;inFlight=null;conflict=false;saveLocal();}
          else if(inFlight){inFlight=null;saveLocal();}
        } else if(!dirty){
          if(localStorage.getItem('finxuz_sync_queue_v1') && JSON.parse(localStorage.getItem('finxuz_sync_queue_v1')).length) throw Error('Sincroniza la cola de la versión anterior antes de migrar.');
          state=await importarVersionAnterior();revision=null;dirty=true;seq++;saveLocal();
        } else if(revision!==null){conflict=true;throw Error('El respaldo remoto no existe; no se sobrescribirá.');} else {inFlight=null;saveLocal();}
        ready=true; showApp(); await asegurarPeriodo(); fetched=true;
      }catch(e){console.error(e); if(!ready){document.getElementById('auth-error').textContent=e.message||'No se pudo cargar Finxuz';document.getElementById('auth-error').classList.remove('hidden');}else mostrarAviso(e.message||'No se pudo conectar');}
      finally{loading=false;actualizarBadgeSync();}
      if(fetched&&ready&&dirty&&!conflict) await procesarColaOffline();
    }

    async function ejecutarCorteSemanalSupabase(){await asegurarPeriodo();}

    async function sincronizarConfigSupabase(){
      if(!ready||!currentUser) return;
      dirty=true;seq++;saveLocal();actualizarBadgeSync();
      // No se bloquea la interfaz por la red; el temporizador reintenta.
      if(!loading&&!inFlight) void procesarColaOffline();
    }

    function aplicarTema() {
      const html = document.documentElement;
      const metaTheme = document.getElementById('meta-theme-color');
      if (state.tema === 'dark') {
        html.classList.add('dark');
        document.getElementById('drawer-tema-label').textContent = 'Cambiar a Claro';
        if (metaTheme) metaTheme.setAttribute('content', '#0F1115');
      } else {
        html.classList.remove('dark');
        document.getElementById('drawer-tema-label').textContent = 'Cambiar a Oscuro';
        if (metaTheme) metaTheme.setAttribute('content', '#FAF8F2');
      }
    }

    async function toggleTema() {
      state.tema = state.tema === 'dark' ? 'light' : 'dark';
      aplicarTema();
      await sincronizarConfigSupabase();
    }

    function abrirDrawer() {
      document.getElementById('drawer-backdrop').classList.remove('hidden');
      document.getElementById('drawer-menu').classList.add('open');
    }

    function cerrarDrawer() {
      document.getElementById('drawer-backdrop').classList.add('hidden');
      document.getElementById('drawer-menu').classList.remove('open');
    }

    function cerrarModal(id) {
      document.getElementById(id).classList.add('hidden');
    }

    function abrirPantalla(nombre) {
      pantallaActual = nombre;
      document.getElementById('pantalla-inicio').classList.toggle('hidden', nombre !== 'inicio');
      document.getElementById('pantalla-historico').classList.toggle('hidden', nombre !== 'historico');
      document.getElementById('pantalla-proyeccion').classList.toggle('hidden', nombre !== 'proyeccion');

      const titulo = document.getElementById('titulo-pantalla');
      if (nombre === 'inicio') titulo.textContent = 'Banco General';
      else if (nombre === 'historico') titulo.textContent = 'Histórico · 5 años';
      else if (nombre === 'proyeccion') titulo.textContent = 'Proyección de Cajitas';
      render();
    }

    // --- MOTOR CONTABLE DINÁMICO ---
    function calcularMetricas() {
      const ingresosBrutosSemana = state.movimientos
        .filter(m => m.tipo === 'ingreso')
        .reduce((acc, m) => acc + m.monto, 0);

      const enviadoACajitasSemana = state.movimientos
        .filter(m => m.tipo === 'transferencia' && m.direccion === 'a_meta')
        .reduce((acc, m) => acc + m.monto, 0);

      const retiradoDeCajitasSemana = state.movimientos
        .filter(m => m.tipo === 'transferencia' && m.direccion === 'desde_meta')
        .reduce((acc, m) => acc + m.monto, 0);

      const netoInmovilizadoCajitasSemana = enviadoACajitasSemana - retiradoDeCajitasSemana;
      const ingresosSemana = ingresosBrutosSemana;
      const baseDisponible = Math.max(0, ingresosBrutosSemana - netoInmovilizadoCajitasSemana);

      const gastosGustos = state.movimientos
        .filter(m => m.tipo === 'gasto' && m.rubro === 'gusto')
        .reduce((acc, m) => acc + m.monto, 0);

      const gastosCuotaSemanal = state.movimientos
        .filter(m => m.tipo === 'gasto' && m.rubro === 'cuota_semanal')
        .reduce((acc, m) => acc + m.monto, 0);

      const totalMetas = state.metas.reduce((acc, m) => acc + m.actual, 0);
      const baseGastosFijos = state.deudas.reduce((acc, d) => acc + (Number(d.monto) || 0), 0);
      const ingresoMensualRef = state.metaIngresoSemanal * 4;

      const cuotaFijosSemanal = money(baseGastosFijos / 4);
      const extraTrasFijos = Math.max(0, baseDisponible - Math.max(cuotaFijosSemanal,gastosCuotaSemanal));
      const desbloqueadoGustos = Math.min(state.topeGustosSemanal, extraTrasFijos);
      const margenGanadoGustos = Math.min(state.bancoGeneral, Math.max(0, desbloqueadoGustos - gastosGustos));

      const cuotaRealSemanal = cuotaFijosSemanal + state.topeGustosSemanal;
      const sobranteTrasCuotaReal = Math.max(0, baseDisponible - Math.max(cuotaFijosSemanal,gastosCuotaSemanal) - Math.max(state.topeGustosSemanal,gastosGustos));
      const disponibleAhorroInversion = Math.min(state.bancoGeneral, sobranteTrasCuotaReal);

      const apartadoGastosFijos = state.deudas.filter(d=>!d.pagado).reduce((a,d)=>a+d.monto,0);
      const extraNoDeudas = disponibleAhorroInversion;

      const totalEgresosSemana = gastosGustos + gastosCuotaSemanal;
      const restanteSemanaPagos = ingresosSemana - totalEgresosSemana - netoInmovilizadoCajitasSemana;

      const comprometidoSemanaBanco = Math.min(state.bancoGeneral, Math.max(0,cuotaFijosSemanal-gastosCuotaSemanal)+Math.max(0,state.topeGustosSemanal-gastosGustos));
      const disponibleOtrasCosasBanco = Math.max(0,state.bancoGeneral-comprometidoSemanaBanco);

      return {
        netoInmovilizadoCajitasSemana,
        ingresosSemana,
        gastosGustos,
        gastosCuotaSemanal,
        totalEgresosSemana,
        totalMetas,
        ingresoMensualRef,
        baseGastosFijos,
        cuotaFijosSemanal,
        cuotaRealSemanal,
        apartadoGastosFijos,
        extraNoDeudas,
        restanteSemanaPagos,
        comprometidoSemanaBanco,
        disponibleOtrasCosasBanco,
        desbloqueadoGustos,
        margenGanadoGustos
      };
    }

    // --- MOVIMIENTOS (SOPORTA OFFLINE + COLA) ---
    function abrirModal(tipo) {
      tipoActual = tipo;
      document.getElementById('modal').classList.remove('hidden');
      document.getElementById('modal-titulo').textContent = tipo === 'ingreso' ? '+ Ingreso a Banco General' : '- Gasto / Pago';
      const select = document.getElementById('input-rubro');

      if (tipo === 'ingreso') {
        document.getElementById('label-rubro').textContent = 'Origen del ingreso';
        select.innerHTML = `
          <option value="reparto">Reparto / Trabajo (Suma a cuota semanal)</option>
          <option value="extra">Ingreso Extra</option>
        `;
      } else {
        document.getElementById('label-rubro').textContent = 'Rubro del gasto';
        select.innerHTML = `
          <option value="gusto">Gustos (Sujeto a margen ganado)</option>
          <option value="cuota_semanal">Pago / Operación (Descuenta de semana y Banco)</option>
        `;
      }

      document.getElementById('input-monto').value = '';
      document.getElementById('input-nota').value = '';
      document.getElementById('input-monto').focus();
    }

    async function guardarMovimiento() {
      const monto = parseFloat(document.getElementById('input-monto').value);
      const rubro = document.getElementById('input-rubro').value;
      const notaInput = document.getElementById('input-nota').value.trim();

      if (!validAmount(monto)) return mostrarAviso('Ingresa un monto válido');

      const fechaTexto = new Date().toLocaleDateString('es-MX', {
        weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
      });

      if (tipoActual === 'gasto' && rubro === 'gusto') {
        const { margenGanadoGustos } = calcularMetricas();
        const disponibleReal = money(Math.max(0, margenGanadoGustos));
        if (monto > disponibleReal) {
          const faltante = money(monto - disponibleReal);
          if (state.colchon >= faltante) {
            gastoPendienteColchon = {
              monto,
              rubro,
              nota: notaInput || 'Gustos',
              fechaTexto,
              tomarDelColchon: faltante
            };
            cerrarModal('modal');
            document.getElementById('texto-confirmar-colchon').textContent =
              `Tu margen ganado de gustos disponible es de $${disponibleReal.toLocaleString('es-MX')}. ` +
              `Para cubrir $${monto.toLocaleString('es-MX')} se tomarán $${faltante.toLocaleString('es-MX')} de tu Colchón ` +
              `(quedarán $${(state.colchon - faltante).toLocaleString('es-MX')} en el Colchón).`;
            document.getElementById('modal-colchon').classList.remove('hidden');
            return;
          } else {
            return mostrarAviso(`Faltan $${faltante.toLocaleString('es-MX')} de margen y tu Colchón tiene $${state.colchon.toLocaleString('es-MX')}.`);
          }
        }
      }

      if (tipoActual === 'gasto' && state.bancoGeneral < monto) {
        return mostrarAviso(`Saldo insuficiente en Banco General ($${state.bancoGeneral.toLocaleString('es-MX')}).`);
      }

      if(!await aplicarMovimiento(tipoActual, monto, rubro, notaInput, fechaTexto, 0))return mostrarAviso('No se pudo registrar el movimiento');
      cerrarModal('modal');
      mostrarAviso('Movimiento registrado · guardado local');
    }

    async function confirmarUsoColchon() {
      if (!gastoPendienteColchon) return;
      const { monto, rubro, nota, fechaTexto, tomarDelColchon } = gastoPendienteColchon;
      const parteBanco = monto - tomarDelColchon;

      if (state.bancoGeneral < parteBanco) {
        gastoPendienteColchon = null;
        document.getElementById('modal-colchon').classList.add('hidden');
        return mostrarAviso(`Saldo insuficiente en Banco General ($${state.bancoGeneral.toLocaleString('es-MX')}).`);
      }

      if(state.colchon < tomarDelColchon) return mostrarAviso("El saldo del colchón cambió.");
      gastoPendienteColchon = null;
      document.getElementById('modal-colchon').classList.add('hidden');
      if(!await aplicarMovimiento('gasto', monto, rubro, `${nota} (Colchón -$${tomarDelColchon})`, fechaTexto, tomarDelColchon))return mostrarAviso('No se pudo registrar el movimiento');
      mostrarAviso('Gasto registrado usando respaldo del Colchón');
    }

    function cancelarUsoColchon() {
      gastoPendienteColchon = null;
      document.getElementById('modal-colchon').classList.add('hidden');
    }

    async function aplicarMovimiento(tipo,monto,rubro,notaInput,fechaTexto,usadoColchon,deudaIdAsociada=null){
      monto=money(monto);usadoColchon=money(usadoColchon||0);if(!validAmount(monto)||usadoColchon>monto||state.colchon<usadoColchon)return false;
      if(tipo==='gasto'&&state.bancoGeneral<money(monto-usadoColchon))return false;
      if(tipo==='ingreso')state.bancoGeneral=money(state.bancoGeneral+monto);else{state.bancoGeneral=money(state.bancoGeneral-monto+usadoColchon);state.colchon=money(state.colchon-usadoColchon);}
      const etiquetaRubro=tipo==='ingreso'?(rubro==='extra'?'Ingreso extra':'Trabajo'):rubro==='gusto'?'Gustos':deudaIdAsociada?'Pago del mes':'Pago / operación';
      addMovement({tipo,monto,rubro,etiquetaRubro,nota:notaInput||etiquetaRubro,usadoColchon,deudaIdAsociada});await commit('Movimiento registrado');return true;
    }

    // --- TRANSFERENCIAS INTERNAS ---
    function abrirModalTransferencia(metaIdPreseleccionada = null, direccionPre = 'a_meta') {
      if (!state.metas.length) return mostrarAviso('Crea primero una Cajita / Meta');
      document.getElementById('modal-transferencia').classList.remove('hidden');
      document.getElementById('transf-direccion').value = direccionPre;

      const sel = document.getElementById('transf-meta-id');
      sel.innerHTML = state.metas.map(m =>
        `<option value="${m.id}" ${String(m.id) === String(metaIdPreseleccionada) ? 'selected' : ''}>${escapeHTML(m.nombre)} ($${m.actual.toLocaleString('es-MX')})</option>`
      ).join('');

      document.getElementById('transf-monto').value = '';
      document.getElementById('transf-nota').value = '';
      actualizarInfoTransferencia();
      document.getElementById('transf-monto').focus();
    }

    function actualizarInfoTransferencia() {
      const dir = document.getElementById('transf-direccion').value;
      const metaId = Number(document.getElementById('transf-meta-id').value);
      const metaObj = state.metas.find(m => m.id === metaId);
      const infoEl = document.getElementById('transf-disponible-info');

      if (dir === 'a_meta') {
        infoEl.innerHTML = `Disponible en Banco General: <strong style="color: var(--text-main);">$${state.bancoGeneral.toLocaleString('es-MX')}</strong>`;
      } else {
        const saldoMeta = metaObj ? metaObj.actual : 0;
        infoEl.innerHTML = `Disponible en Cajita "${escapeHTML(metaObj ? metaObj.nombre : '')}": <strong style="color: var(--text-main);">$${saldoMeta.toLocaleString('es-MX')}</strong>`;
      }
    }

    async function ejecutarTransferencia(){
      const dir=document.getElementById('transf-direccion').value, id=Number(document.getElementById('transf-meta-id').value), monto=Number(document.getElementById('transf-monto').value), meta=state.metas.find(m=>m.id===id);
      if(!meta||!validAmount(monto)||!['a_meta','desde_meta'].includes(dir))return mostrarAviso('Verifica cajita y monto');
      if(dir==='a_meta'){if(state.bancoGeneral<monto)return mostrarAviso('Saldo insuficiente');if(monto>calcularMetricas().disponibleOtrasCosasBanco&&!confirm('Esta transferencia utiliza dinero reservado. ¿Continuar?'))return;state.bancoGeneral=money(state.bancoGeneral-monto);meta.actual=money(meta.actual+monto);}else{if(meta.actual<monto)return mostrarAviso('Saldo insuficiente en cajita');meta.actual=money(meta.actual-monto);state.bancoGeneral=money(state.bancoGeneral+monto);}
      addMovement({tipo:'transferencia',direccion:dir,monto,rubro:`meta_${id}`,metaIdAsociada:id,etiquetaRubro:dir==='a_meta'?'Ahorro':'Retiro',nota:document.getElementById('transf-nota').value.trim()||meta.nombre});cerrarModal('modal-transferencia');await commit('Transferencia registrada');
    }

    async function eliminarMovimiento(id){
      const m=state.movimientos.find(x=>x.id===id);if(!m)return;if(m.tipo==='ajuste')return mostrarAviso('Los ajustes se conservan en el historial');
      if(!confirm('¿Revertir este movimiento? Solo hazlo si fue un error de registro.'))return;
      if(m.tipo==='ingreso'){if(state.bancoGeneral<m.monto)return mostrarAviso('No hay saldo para revertir este ingreso');state.bancoGeneral=money(state.bancoGeneral-m.monto);}
      else if(m.tipo==='gasto'){state.bancoGeneral=money(state.bancoGeneral+m.monto-(m.usadoColchon||0));state.colchon=money(state.colchon+(m.usadoColchon||0));const d=state.deudas.find(x=>x.id===m.deudaIdAsociada);if(d&&(!m.periodoPago||m.periodoPago===state.mesPagos)&&(!d.movimientoId||d.movimientoId===m.id)){d.pagado=false;d.movimientoId=null;}}
      else{const meta=state.metas.find(x=>x.id===m.metaIdAsociada);if(!meta)return mostrarAviso('La cajita ya no existe');if(m.direccion==='a_meta'){if(meta.actual<m.monto)return mostrarAviso('No hay saldo para revertir');meta.actual=money(meta.actual-m.monto);state.bancoGeneral=money(state.bancoGeneral+m.monto);}else{if(state.bancoGeneral<m.monto)return mostrarAviso('No hay saldo para revertir');state.bancoGeneral=money(state.bancoGeneral-m.monto);meta.actual=money(meta.actual+m.monto);}}
      state.movimientos=state.movimientos.filter(x=>x.id!==id);await commit('Movimiento revertido');
    }

    // --- PAGOS MES ---
    function abrirModalDeuda(id = null) {
      document.getElementById('modal-deuda').classList.remove('hidden');
      if (id) {
        const d = state.deudas.find(x => x.id === id);
        document.getElementById('modal-deuda-titulo').textContent = 'Editar Pago';
        document.getElementById('deuda-edit-id').value = d.id;
        document.getElementById('deuda-nombre').value = d.nombre;
        document.getElementById('deuda-monto').value = d.monto;
      } else {
        document.getElementById('modal-deuda-titulo').textContent = 'Nuevo Pago';
        document.getElementById('deuda-edit-id').value = '';
        document.getElementById('deuda-nombre').value = '';
        document.getElementById('deuda-monto').value = '';
      }
    }

    async function guardarDeuda(){const id=Number(document.getElementById('deuda-edit-id').value),nombre=document.getElementById('deuda-nombre').value.trim(),monto=Number(document.getElementById('deuda-monto').value);if(!nombre||!validAmount(monto))return mostrarAviso('Verifica concepto y monto');const d=state.deudas.find(x=>x.id===id);if(d){if(d.pagado)return mostrarAviso('No edites un pago ya realizado; espera al próximo período');Object.assign(d,{nombre,monto});}else state.deudas.push({id:nextId(),nombre,monto,pagado:false});cerrarModal('modal-deuda');await commit('Pago actualizado');}

    async function eliminarDeuda(e,id){e.stopPropagation();if(!confirm('¿Eliminar obligación recurrente? Los movimientos anteriores se conservan.'))return;state.deudas=state.deudas.filter(d=>d.id!==id);await commit('Obligación eliminada');}

    async function toggleDeuda(id){const d=state.deudas.find(x=>x.id===id);if(!d)return;if(d.pagado){const m=state.movimientos.find(x=>x.id===d.movimientoId||(!d.movimientoId&&x.deudaIdAsociada===id));if(!m)return mostrarAviso('Pago de una semana cerrada: no se revierte automáticamente');return eliminarMovimiento(m.id);}if(state.bancoGeneral<d.monto)return mostrarAviso('Saldo insuficiente');if(!confirm(`¿Registrar pago de $${d.monto.toLocaleString('es-MX')}?`))return;state.bancoGeneral=money(state.bancoGeneral-d.monto);d.pagado=true;addMovement({tipo:'gasto',rubro:'cuota_semanal',etiquetaRubro:'Pago del mes',monto:d.monto,nota:d.nombre,deudaIdAsociada:id,periodoPago:state.mesPagos,usadoColchon:0});d.movimientoId=state.movimientos[0].id;await commit('Pago registrado');}

    // --- CAJITAS ---
    function abrirModalMeta(id = null) {
      document.getElementById('modal-meta').classList.remove('hidden');
      if (id) {
        const m = state.metas.find(x => x.id === id);
        document.getElementById('modal-meta-titulo').textContent = 'Editar Cajita';
        document.getElementById('meta-edit-id').value = m.id;
        document.getElementById('meta-nombre').value = m.nombre;
        document.getElementById('meta-nota').value = m.nota || '';
        document.getElementById('meta-actual').value = m.actual;
        document.getElementById('meta-objetivo').value = m.objetivo;
      } else {
        document.getElementById('modal-meta-titulo').textContent = 'Nueva Cajita';
        document.getElementById('meta-edit-id').value = '';
        document.getElementById('meta-nombre').value = '';
        document.getElementById('meta-nota').value = 'Meta 2027';
        document.getElementById('meta-actual').value = '0';
        document.getElementById('meta-objetivo').value = '';
      }
    }

    async function guardarMeta(){const id=Number(document.getElementById('meta-edit-id').value),nombre=document.getElementById('meta-nombre').value.trim(),nota=document.getElementById('meta-nota').value.trim(),objetivo=Number(document.getElementById('meta-objetivo').value);if(!nombre||!validAmount(objetivo))return mostrarAviso('Verifica nombre y objetivo');const m=state.metas.find(x=>x.id===id);if(m)Object.assign(m,{nombre,nota,objetivo});else state.metas.push({id:nextId(),nombre,nota,objetivo,actual:0});cerrarModal('modal-meta');await commit('Cajita guardada');}

    async function eliminarMeta(id){const m=state.metas.find(x=>x.id===id);if(!m)return;if(m.actual!==0)return mostrarAviso('Retira el saldo antes de eliminar la cajita');if(state.movimientos.some(x=>x.metaIdAsociada===id))return mostrarAviso('Espera al cierre semanal para eliminar esta cajita');if(!confirm('¿Eliminar cajita vacía?'))return;state.metas=state.metas.filter(x=>x.id!==id);await commit('Cajita eliminada');}

    // --- AJUSTES Y CUENTA ---
    function abrirAjustesSemana() {
      document.getElementById('modal-ajustes').classList.remove('hidden');
      document.getElementById('ajuste-banco').value = state.bancoGeneral;
      document.getElementById('ajuste-colchon').value = state.colchon;
      document.getElementById('ajuste-meta-sem').value = state.metaIngresoSemanal;
      document.getElementById('ajuste-tope-gustos').value = state.topeGustosSemanal;
    }

    async function guardarAjustes(){const banco=Number(document.getElementById('ajuste-banco').value),colchon=Number(document.getElementById('ajuste-colchon').value),meta=Number(document.getElementById('ajuste-meta-sem').value),tope=Number(document.getElementById('ajuste-tope-gustos').value);if(![banco,colchon,tope].every(n=>validAmount(n,true))||!validAmount(meta))return mostrarAviso('Valores inválidos');if(banco!==state.bancoGeneral||colchon!==state.colchon){if(!confirm('¿Conciliar saldos con tu dinero real? No cuenta como ingreso.'))return;for(const [k,n] of [['bancoGeneral',banco],['colchon',colchon]])if(n!==state[k])addMovement({tipo:'ajuste',monto:Math.abs(money(n-state[k])),rubro:k,etiquetaRubro:'Conciliación',nota:`${k}: $${state[k]} → $${n}`});}Object.assign(state,{bancoGeneral:banco,colchon,topeGustosSemanal:tope,metaIngresoSemanal:meta});cerrarModal('modal-ajustes');await commit('Ajustes guardados');}

    function abrirModalCuenta() {
      document.getElementById('modal-cuenta').classList.remove('hidden');
      document.getElementById('cuenta-plan').textContent = 'Finxuz Personal';
      document.getElementById('cuenta-corte').textContent = state.suscripcionVenceEn || '—';
      document.getElementById('cuenta-cola-pendiente').textContent = obtenerColaOffline().length;
      document.getElementById('cuenta-banco').textContent = `$${state.bancoGeneral.toLocaleString('es-MX')}`;
      document.getElementById('cuenta-colchon').textContent = `$${state.colchon.toLocaleString('es-MX')}`;
    }

    function exportarRespaldoJSON() {
      const payload = JSON.stringify(state, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `finxuz-respaldo-${formatearFechaLocalISO(new Date())}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      mostrarAviso('Respaldo descargado');
    }

    async function importarRespaldoJSON(event){const f=event.target.files?.[0];if(!f)return;try{const candidate=validateState(JSON.parse(await f.text()));if(!confirm('¿Reemplazar tus datos actuales? Exporta primero un respaldo.'))return;state=candidate;await asegurarPeriodo();aplicarTema();cerrarModal('modal-cuenta');await commit('Respaldo restaurado');}catch(e){mostrarAviso(e.message||'Archivo inválido');}finally{event.target.value='';}}

    function solicitarReinicioFabrica(){cerrarModal("modal-cuenta");abrirAjustesSemana();}

    function cambiarTab(tab){tabActual=tab;for(const t of ['movimientos','deudas','metas']){document.getElementById(`vista-${t}`).classList.toggle('hidden',t!==tab);const b=document.getElementById(`tab-${t}`);b.className=`py-2 text-xs font-semibold rounded-xl ${t===tab?'tab-active':'tab-inactive'}`;b.setAttribute('aria-pressed',String(t===tab));}}

    // --- HISTÓRICO Y PROYECCIÓN ---
    function obtenerMesKeyDesdeSemana(semanaKey) {
      return (semanaKey || '').slice(0, 7);
    }

    function formatearEtiquetaMes(mesKey) {
      if (!mesKey || mesKey === 'todos') return 'Todos los meses';
      const [y, m] = mesKey.split('-').map(Number);
      const fecha = new Date(y, m - 1, 1);
      const texto = fecha.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
      return texto.charAt(0).toUpperCase() + texto.slice(1);
    }

    function sincronizarSelectoresCalendario() {
      const selMes = document.getElementById('filtro-hist-mes');
      const selSem = document.getElementById('filtro-hist-semana');
      if (!selMes || !selSem) return;

      const mesesUnicos = [...new Set(
        state.historialSemanas.map(s => obtenerMesKeyDesdeSemana(s.semanaKey)).filter(Boolean)
      )].sort((a, b) => b.localeCompare(a));

      if (filtroHistMes !== 'todos' && !mesesUnicos.includes(filtroHistMes)) filtroHistMes = 'todos';

      selMes.innerHTML = `<option value="todos">Todos los meses</option>` + mesesUnicos.map(mKey =>
        `<option value="${mKey}" ${filtroHistMes === mKey ? 'selected' : ''}>${formatearEtiquetaMes(mKey)}</option>`
      ).join('');

      const semanasDisponibles = state.historialSemanas.filter(s =>
        filtroHistMes === 'todos' || obtenerMesKeyDesdeSemana(s.semanaKey) === filtroHistMes
      );

      if (filtroHistSemana !== 'todas' && !semanasDisponibles.some(s => String(s.id) === String(filtroHistSemana))) {
        filtroHistSemana = 'todas';
      }

      selSem.innerHTML = `<option value="todas">Todas (${semanasDisponibles.length})</option>` + semanasDisponibles.map(s =>
        `<option value="${s.id}" ${String(filtroHistSemana) === String(s.id) ? 'selected' : ''}>${escapeHTML(s.etiqueta)}</option>`
      ).join('');
    }

    function alCambiarMesHistorico() {
      filtroHistMes = document.getElementById('filtro-hist-mes').value;
      filtroHistSemana = 'todas';
      renderHistoricoYProyeccion();
    }

    function limpiarFiltroHistorico() {
      filtroHistMes = 'todos';
      filtroHistSemana = 'todas';
      renderHistoricoYProyeccion();
    }

    function abrirModalHistoricoMov(semanaId) {
      const sem = state.historialSemanas.find(s => s.id === semanaId);
      if (!sem) return;
      document.getElementById('hist-semana-id').value = sem.id;
      document.getElementById('hist-modal-semana-label').textContent = sem.etiqueta;
      document.getElementById('hist-tipo').value = 'ingreso';
      actualizarRubrosHistorico();
      document.getElementById('hist-monto').value = '';
      document.getElementById('hist-nota').value = '';
      document.getElementById('modal-historico-mov').classList.remove('hidden');
      document.getElementById('hist-monto').focus();
    }

    function actualizarRubrosHistorico() {
      const tipo = document.getElementById('hist-tipo').value;
      const sel = document.getElementById('hist-rubro');
      if (tipo === 'ingreso') {
        sel.innerHTML = `<option value="reparto">Reparto / Trabajo</option><option value="extra">Ingreso Extra</option>`;
      } else {
        sel.innerHTML = `<option value="gusto">Gustos</option><option value="cuota_semanal">Pago / Operación</option>`;
      }
    }

    async function guardarMovimientoHistoricoModal(){mostrarAviso('Histórico protegido. Registra una conciliación en Ajustes.');}

    async function eliminarMovimientoHistorico(){mostrarAviso('Histórico protegido.');}

    function recalcularTotalesSemana(sem){const movs=sem.movimientos||[];sem.ingresos=money(movs.filter(m=>m.tipo==='ingreso').reduce((a,m)=>a+m.monto,0));sem.gastos=money(movs.filter(m=>m.tipo==='gasto').reduce((a,m)=>a+m.monto,0));}

    function renderHistoricoYProyeccion() {
      const { ingresosSemana, totalEgresosSemana } = calcularMetricas();
      sincronizarSelectoresCalendario();

      const unicas = [];
      const vistas = new Set();
      for (const s of state.historialSemanas) {
        const key = s.semanaKey || s.etiqueta;
        if (!vistas.has(key)) {
          vistas.add(key);
          unicas.push(s);
        }
        if (unicas.length >= 6) break;
      }

      const seriesSemanas = [
        ...unicas.reverse(),
        { etiqueta: 'Actual', ingresos: ingresosSemana, gastos: totalEgresosSemana }
      ];

      const maxVal = Math.max(1000, ...seriesSemanas.map(s => Math.max(s.ingresos, s.gastos)));
      const barW = 34;
      const gap = 24;
      const chartW = Math.max(260, seriesSemanas.length * (barW * 2 + gap) + 20);
      const chartH = 120;

      const barrasHtml = seriesSemanas.map((s, idx) => {
        const xBase = 16 + idx * (barW * 2 + gap);
        const hIng = Math.round((s.ingresos / maxVal) * 85);
        const hGas = Math.round((s.gastos / maxVal) * 85);
        return `
          <rect x="${xBase}" y="${95 - hIng}" width="${barW - 4}" height="${hIng}" rx="5" fill="#6EE7B7" opacity="0.85"></rect>
          <rect x="${xBase + barW - 2}" y="${95 - hGas}" width="${barW - 4}" height="${hGas}" rx="5" fill="#9E4747" opacity="0.9"></rect>
          <text x="${xBase + barW - 3}" y="112" text-anchor="middle" font-size="9" fill="currentColor" opacity="0.75">${escapeHTML(s.etiqueta)}</text>
        `;
      }).join('');

      document.getElementById('grafica-semanas').innerHTML = `
        <div class="overflow-x-auto" style="color: var(--text-muted);">
          <svg width="${chartW}" height="${chartH}" viewBox="0 0 ${chartW} ${chartH}">
            <line x1="10" y1="95" x2="${chartW - 10}" y2="95" stroke="currentColor" stroke-opacity="0.2" stroke-width="1"/>
            ${barrasHtml}
          </svg>
        </div>
      `;

      const semanasFiltradas = state.historialSemanas.filter(s => {
        const coincideMes = filtroHistMes === 'todos' || obtenerMesKeyDesdeSemana(s.semanaKey) === filtroHistMes;
        const coincideSem = filtroHistSemana === 'todas' || String(s.id) === String(filtroHistSemana);
        return coincideMes && coincideSem;
      });

      const sumIng = semanasFiltradas.reduce((a, b) => a + (b.ingresos || 0), 0);
      const sumGas = semanasFiltradas.reduce((a, b) => a + (b.gastos || 0), 0);
      const balanceFiltro = sumIng - sumGas;
      document.getElementById('resumen-filtro-historico').innerHTML =
        `Mostrando <strong>${semanasFiltradas.length}</strong> semana(s) · Ingresos: <strong>$${sumIng.toLocaleString('es-MX')}</strong> · Gastos: <strong>$${sumGas.toLocaleString('es-MX')}</strong> · Neto: <strong>${formatearMontoConSigno(balanceFiltro, balanceFiltro >= 0 ? '+' : '-')}</strong>`;

      const archivadasHtml = semanasFiltradas.length === 0
        ? `<div class="wg-card p-4 text-xs text-center" style="color: var(--text-muted);">No hay semanas archivadas en este filtro.</div>`
        : semanasFiltradas.map(s => {
          const movs = s.movimientos || [];
          const ing = s.ingresos || 0;
          const gas = s.gastos || 0;
          return `
            <div class="wg-card p-4 space-y-2.5">
              <div class="flex justify-between items-start gap-2">
                <div>
                  <h4 class="text-sm font-bold" style="margin:0;">${escapeHTML(s.etiqueta)}</h4>
                  <p class="text-xs tabular-nums" style="color: var(--text-muted); margin:0.2rem 0 0;">
                    Ingresos: <strong>${formatearMontoConSigno(ing, '+')}</strong> · Gastos: <strong>${formatearMontoConSigno(gas, '-')}</strong>
                  </p>
                </div>
                
              </div>
              ${movs.length > 0 ? `
                <div class="space-y-1.5 pt-2" style="border-top: 1px solid var(--border-subtle);">
                  ${movs.map(m => `
                    <div class="flex justify-between items-center text-xs tabular-nums">
                      <span>${escapeHTML(m.nota)} <span style="color:var(--text-muted);">(${escapeHTML(m.fecha)})</span></span>
                      <div class="flex items-center gap-2">
                        <span>${formatearMontoConSigno(m.monto, m.tipo === 'ingreso' ? '+' : '-')}</span>
                        
                      </div>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('');

      document.getElementById('lista-historial-semanas').innerHTML = archivadasHtml;

      const semanasRef = Math.max(1, state.historialSemanas.length);
      const promedioIngresoSem = state.historialSemanas.length > 0
        ? state.historialSemanas.reduce((a, b) => a + (b.ingresos || 0), 0) / semanasRef
        : ingresosSemana;
      const semanasMuestra = state.historialSemanas.slice(0, 12);

      document.getElementById('grafica-proyeccion-metas').innerHTML = state.metas.map(m => {
        const ritmo = semanasMuestra.length ? Math.max(0,semanasMuestra.flatMap(s=>s.movimientos||[]).filter(x=>x.tipo==='transferencia'&&x.metaIdAsociada===m.id).reduce((a,x)=>a+(x.direccion==='a_meta'?x.monto:-x.monto),0)/semanasMuestra.length) : 0;
        const proyectado = Math.max(m.actual,Math.min(m.objetivo,m.actual+ritmo*26));
        const pctActual = Math.min(100, Math.round((m.actual / m.objetivo) * 100));
        const pctProy = Math.min(100, Math.round((proyectado / m.objetivo) * 100));
        return `
          <div class="py-2.5 space-y-1.5" style="border-top: 1px solid var(--border-subtle);">
            <div class="flex justify-between text-xs tabular-nums">
              <span class="font-semibold truncate pr-2">${escapeHTML(m.nombre)}</span>
              <span style="color: var(--accent-gold);">6m: ~$${proyectado.toLocaleString('es-MX')}</span>
            </div>
            <div class="w-full h-2 rounded-full overflow-hidden" style="background-color: var(--border-subtle);">
              <div class="h-2 rounded-full" style="width: ${pctProy}%; background-color: rgba(229, 181, 103, 0.45);"></div>
              <div class="h-2 rounded-full -mt-2" style="width: ${pctActual}%; background-color: var(--accent-secondary);"></div>
            </div>
            <div class="flex justify-between text-[10px] tabular-nums" style="color: var(--text-muted);">
              <span>Hoy: $${m.actual.toLocaleString('es-MX')} (${pctActual}%)</span>
              <span>Meta: $${m.objetivo.toLocaleString('es-MX')}</span>
            </div>
          </div>
        `;
      }).join('');
    }

    function render() {
      document.getElementById('fecha-actual').textContent = new Date().toLocaleDateString('es-MX', {
        weekday: 'long', day: 'numeric', month: 'long'
      });

      const rangoActivo = formatearRangoSemana(state.semanaActualKey || obtenerLunesKey());
      document.getElementById('etiqueta-semana-activa').textContent = `Semana activa (${rangoActivo})`;

      const {
        netoInmovilizadoCajitasSemana,
        ingresosSemana,
        totalEgresosSemana,
        totalMetas,
        baseGastosFijos,
        cuotaFijosSemanal,
        cuotaRealSemanal,
        apartadoGastosFijos,
        extraNoDeudas,
        restanteSemanaPagos,
        comprometidoSemanaBanco,
        disponibleOtrasCosasBanco,
        margenGanadoGustos
      } = calcularMetricas();

      document.getElementById('saldo-banco-general').textContent = `$${state.bancoGeneral.toLocaleString('es-MX')}`;
      document.getElementById('banco-reservado-semana').textContent = `$${comprometidoSemanaBanco.toLocaleString('es-MX')}`;
      document.getElementById('banco-disponible-extra').textContent = `$${disponibleOtrasCosasBanco.toLocaleString('es-MX')}`;

      document.getElementById('extra-no-deudas').textContent = `$${extraNoDeudas.toLocaleString('es-MX')}`;
      const elRestanteSem = document.getElementById('restante-semana-pagos');
      elRestanteSem.textContent = formatearMontoConSigno(restanteSemanaPagos, restanteSemanaPagos >= 0 ? '' : '-');
      elRestanteSem.style.color = restanteSemanaPagos < 0 ? 'var(--expense-tone)' : 'var(--text-main)';

      const elLibre = document.getElementById('libre-gustos');
      const badge = document.getElementById('badge-semaforo');
      const msg = document.getElementById('mensaje-semaforo');
      const disponibleMostrar = Math.max(0, margenGanadoGustos);
      document.getElementById("barra-gustos").style.width = `${state.topeGustosSemanal ? Math.min(100,100*disponibleMostrar/state.topeGustosSemanal):0}%`;

      elLibre.textContent = `$${disponibleMostrar.toLocaleString('es-MX')}`;
      document.getElementById('texto-colchon').textContent = `$${state.colchon.toLocaleString('es-MX')}`;

      const falta=Math.max(0,cuotaFijosSemanal-Math.max(0,ingresosSemana-netoInmovilizadoCajitasSemana));
      badge.style.backgroundColor='var(--bg-card-alt)';badge.style.color='var(--text-muted)';elLibre.style.color=disponibleMostrar>0?'var(--positive-tone)':'var(--text-main)';
      badge.textContent=disponibleMostrar>0?'Disponible':falta>0?'Por desbloquear':'Sin margen';
      msg.textContent=falta>0?`Te faltan $${falta.toLocaleString('es-MX')}  de fondos computables para cubrir la cuota fija.`:disponibleMostrar>0?`Puedes gastar hasta $${disponibleMostrar.toLocaleString('es-MX')} ahora. Tope semanal: $${state.topeGustosSemanal.toLocaleString('es-MX')}.`:'Sin margen disponible. Revisa tus gastos, apartados y saldo antes de usar el colchón.';

      const pct = Math.min(100, Math.round((ingresosSemana / state.metaIngresoSemanal) * 100));
      document.getElementById('texto-cuota').textContent = `$${ingresosSemana.toLocaleString('es-MX')} / $${state.metaIngresoSemanal.toLocaleString('es-MX')}`;
      document.getElementById('barra-cuota').style.width = `${pct}%`;
      document.getElementById('porcentaje-cuota').textContent = `${pct}%`;
      const faltanteMetaDeseada = Math.max(0, state.metaIngresoSemanal - ingresosSemana);
      document.getElementById('faltante-cuota').textContent = faltanteMetaDeseada > 0
        ? `Cuota real: $${cuotaRealSemanal.toLocaleString('es-MX')} · Faltan $${faltanteMetaDeseada.toLocaleString('es-MX')} para meta deseada`
        : `Meta deseada cubierta (Cuota real: $${cuotaRealSemanal.toLocaleString('es-MX')})`;
      document.getElementById('desglose-cuota').textContent =
        `Gastos fijos mes: $${baseGastosFijos.toLocaleString('es-MX')} (÷4 = $${cuotaFijosSemanal.toLocaleString('es-MX')}/sem) · Cuota real: $${cuotaRealSemanal.toLocaleString('es-MX')} · En Cajitas (sem): $${Math.max(0, netoInmovilizadoCajitasSemana).toLocaleString('es-MX')} · Pagos/Gastos (sem): $${totalEgresosSemana.toLocaleString('es-MX')}.`;

      document.getElementById('bolsa-deudas').textContent = `$${apartadoGastosFijos.toLocaleString('es-MX')}`;
      document.getElementById('subtexto-fijos-sem').textContent = `Cuota/sem: $${cuotaFijosSemanal.toLocaleString('es-MX')}`;
      document.getElementById('bolsa-colchon').textContent = `$${state.colchon.toLocaleString('es-MX')}`;
      document.getElementById('bolsa-metas').textContent = `$${totalMetas.toLocaleString('es-MX')}`;
      document.getElementById('resumen-colchon').textContent = `$${state.colchon.toLocaleString('es-MX')} MXN`;

      document.getElementById('lista-movimientos').innerHTML = state.movimientos.length === 0
        ? `<div class="wg-card p-6 text-center"><p class="text-xs" style="color: var(--text-muted); margin:0;">Registra un ingreso a tu Banco General, palomea un pago o mueve dinero a una Cajita.</p></div>`
        : state.movimientos.map(m => {
          const colorMonto = m.tipo === 'ingreso' ? 'var(--positive-tone)' : m.tipo === 'transferencia' ? 'var(--transfer-tone)' : 'var(--expense-tone)';
          const prefijo = m.tipo === 'ingreso' ? '+' : m.tipo === 'transferencia' ? '⇄ ' : '-';
          return `
            <div class="wg-card p-3.5 flex justify-between items-center gap-2">
              <div>
                <p class="text-sm font-medium" style="margin:0;">${escapeHTML(m.nota)}</p>
                <p class="text-[11px]" style="color: var(--text-muted); margin:0.15rem 0 0;">${escapeHTML(m.fecha)} · ${escapeHTML(m.etiquetaRubro || m.rubro)}</p>
              </div>
              <div class="flex items-center gap-2.5">
                <span class="font-bold text-sm tabular-nums" style="color: ${colorMonto};">
                  ${m.tipo === 'transferencia' ? `${prefijo}$${m.monto.toLocaleString('es-MX')}` : formatearMontoConSigno(m.monto, prefijo)}
                </span>
                <button onclick="eliminarMovimiento(${m.id})" class="text-xs px-1.5 py-0.5 rounded" style="color: var(--text-muted); background:transparent;" title="Revertir">×</button>
              </div>
            </div>
          `;
        }).join('');

      const totalDeudasMes = state.deudas.reduce((a, b) => a + b.monto, 0);
      const pagadoDeudasMes = state.deudas.filter(d => d.pagado).reduce((a, b) => a + b.monto, 0);

      document.getElementById('lista-deudas').innerHTML = `
        <div class="wg-card-alt p-3 flex justify-between text-xs mb-1 tabular-nums">
          <span style="color: var(--text-muted);">Pagado: <strong style="color: var(--text-main);">$${pagadoDeudasMes.toLocaleString('es-MX')}</strong></span>
          <span style="color: var(--text-muted);">Total Gastos Fijos: <strong style="color: var(--text-main);">$${totalDeudasMes.toLocaleString('es-MX')}</strong></span>
        </div>
      ` + state.deudas.map(d => `
        <div onclick="toggleDeuda(${d.id})" class="wg-card p-3.5 flex justify-between items-center ${d.pagado ? 'opacity-60' : ''}" style="cursor:pointer;">
          <div class="flex items-center gap-3">
            <span aria-hidden="true" class="text-lg">${d.pagado ? '✓' : '○'}</span>
            <span class="text-sm ${d.pagado ? 'line-through' : 'font-medium'}" style="color: ${d.pagado ? 'var(--text-muted)' : 'var(--text-main)'};">${escapeHTML(d.nombre)}</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold tabular-nums">$${d.monto.toLocaleString('es-MX')}</span>
            <button onclick="event.stopPropagation(); abrirModalDeuda(${d.id})" class="text-[11px] px-2 py-1 rounded-lg btn-secondary">Editar</button>
            <button onclick="eliminarDeuda(event, ${d.id})" class="text-xs px-1.5 py-1" style="color: var(--expense-tone); background:transparent;">×</button>
          </div>
        </div>
      `).join('');

      document.getElementById('lista-metas').innerHTML = state.metas.map(meta => {
        const p = Math.min(100, Math.round((meta.actual / meta.objetivo) * 100));
        const faltanteMeta = Math.max(0, meta.objetivo - meta.actual);
        return `
          <div class="wg-card p-4 space-y-2.5">
            <div class="flex justify-between items-start gap-2">
              <div>
                <h3 class="text-sm font-bold" style="margin:0;">${escapeHTML(meta.nombre)}</h3>
                <p class="text-[11px]" style="color: var(--text-muted); margin:0.15rem 0 0;">${escapeHTML(meta.nota)}</p>
              </div>
              <div class="flex gap-1.5">
                <button onclick="abrirModalMeta(${meta.id})" class="btn-secondary text-[11px] font-semibold px-2.5 py-1 rounded-lg">Editar</button>
                <button onclick="eliminarMeta(${meta.id})" class="text-xs px-1.5 py-1" style="color: var(--expense-tone); background:transparent;">×</button>
              </div>
            </div>

            <div class="flex justify-between text-xs tabular-nums">
              <span class="font-semibold">$${meta.actual.toLocaleString('es-MX')} en Cajita</span>
              <span style="color: var(--text-muted);">Faltan $${faltanteMeta.toLocaleString('es-MX')} de $${meta.objetivo.toLocaleString('es-MX')}</span>
            </div>

            <div class="w-full rounded-full h-2.5 overflow-hidden" style="background-color: var(--border-subtle);">
              <div class="h-2.5 rounded-full" style="width: ${p}%; background-color: ${p >= 100 ? 'var(--accent-gold)' : 'var(--accent-secondary)'}; transition: width 0.3s ease;"></div>
            </div>

            <div class="flex justify-between items-center pt-1">
              <span class="text-[11px] font-semibold tabular-nums" style="color: var(--accent-gold);">${p}%</span>
              <div class="flex gap-1.5">
                <button onclick="abrirModalTransferencia(${meta.id}, 'desde_meta')" class="btn-secondary text-[11px] font-semibold px-2.5 py-1 rounded-lg">Retirar</button>
                <button onclick="abrirModalTransferencia(${meta.id}, 'a_meta')" class="btn-primary text-[11px] font-semibold px-3 py-1 rounded-lg">+ Abonar</button>
              </div>
            </div>
          </div>
        `;
      }).join('');

      if(pantallaActual!=="inicio") renderHistoricoYProyeccion();
    }

    // Ciclo local y sincronización.
    window.addEventListener('online',()=>void cargarDesdeSupabase());
    window.addEventListener('offline',()=>actualizarBadgeSync());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ready){void asegurarPeriodo();if(navigator.onLine)void cargarDesdeSupabase();}});
    // Antes de cualquier interacción, actualiza período local. No ejecuta tareas ocultas.
    document.addEventListener('click',e=>{if(ready&&loading&&e.target.closest('button, #lista-deudas')){e.stopImmediatePropagation();e.preventDefault();mostrarAviso('Sincronizando; intenta de nuevo.');return;}if(ready)void asegurarPeriodo();},true);
    (async()=>{if(!sb){document.getElementById('auth-error').textContent='No se pudo cargar la biblioteca de conexión. Abre Finxuz con internet.';document.getElementById('auth-error').classList.remove('hidden');return;}try{const {data:{session}}=await sb.auth.getSession();if(session?.user){currentUser=session.user;await cargarDesdeSupabase();}}catch(e){console.error(e);}})();
    setInterval(()=>{if(!ready)return;void asegurarPeriodo();if(dirty&&!procesandoCola&&navigator.onLine)void cargarDesdeSupabase();},30000);
    if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(console.error));
