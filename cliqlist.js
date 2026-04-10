class ZohoAttendanceFetcher {
    constructor() {
        this.delayBetweenRequests = 3000; // 3 segundos entre usuarios
        this.maxRetries = 3;
        this.retryDelay = 5000; // 5 segundos base para reintentos
        this.Text = "UID,NAME,DATE,CHECKIN,CHECKOUT,INTERVAL\n";
        this.processedUsers = 0;
        this.failedUsers = [];
        this.totalUsers = 0;
        this.allRecords = [];
        
        // Obtener token CSRF - MÉTODO MEJORADO
        this.cookieCT_CSRF_TOKEN = this.getCsrfToken();
        
        // Configurar fechas
        this.setupDates();
    }
    
    getCsrfToken() {
        // Método 1: Desde cookies
        const cookieMatch = document.cookie.match(/CT_CSRF_TOKEN=([^;]+)/);
        if (cookieMatch) return cookieMatch[1];
        
        // Método 2: Desde localStorage (donde Zoho podría guardarlo)
        const storageToken = localStorage.getItem('CT_CSRF_TOKEN');
        if (storageToken) return storageToken;
        
        // Método 3: Buscar en el DOM (Zoho a veces lo inyecta)
        const metaToken = document.querySelector('meta[name="csrf-token"]');
        if (metaToken) return metaToken.getAttribute('content');
        
        console.error("❌ No se pudo obtener el token CSRF");
        return "";
    }
    
    setupDates() {
        const today = Math.floor(+new Date());
        const currentDayOfWeek = this.getDayOfWeek(today);
        
        if (currentDayOfWeek !== 'Monday') {
            this.dateStart = this.dateConverter(this.getLastMonday(today));
            this.dateEnd = this.dateConverter(today);
        } else {
            this.dateStart = this.dateConverter(today - (86400000 * 7));
            this.dateEnd = this.dateConverter(today - 86400000);
        }
        
        console.log(`Rango de fechas: ${this.dateStart} al ${this.dateEnd}`);
    }
    
    dateConverter(UNIX_timestamp) {
        const a = new Date(UNIX_timestamp);
        return `${a.getFullYear()}-${a.getMonth() + 1}-${a.getDate()}`;
    }
    
    getDayOfWeek(UNIX_timestamp) {
        const a = new Date(UNIX_timestamp);
        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        return days[a.getDay()];
    }
    
    getLastMonday(UNIX_timestamp) {
        const today = new Date(UNIX_timestamp);
        const dayOfWeek = today.getDay();
        const daysSinceLastMonday = (dayOfWeek + 6) % 7;
        const lastMonday = new Date(today);
        lastMonday.setDate(today.getDate() - daysSinceLastMonday);
        return lastMonday.getTime();
    }
    
    timeConverter(UNIX_timestamp) {
        const a = new Date(UNIX_timestamp);
        return `${a.getHours()}:${String(a.getMinutes()).padStart(2, '0')}`;
    }
    
    async makeRequest(url, options = {}, retryCount = 0) {
        // Headers completos como en tu script original que funcionaba
        const defaultOptions = {
            "credentials": "include",
            "headers": {
                "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
                "Accept": "*/*",
                "Accept-Language": "es,en;q=0.7,fr;q=0.3",
                "X-XHR-exception": "true",
                "X-ZCSRF-TOKEN": "zchat_csrparam=" + this.cookieCT_CSRF_TOKEN,
                "X-Client-Version": "9514504",
                "Sec-Fetch-Dest": "empty",
                "Sec-Fetch-Mode": "cors",
                "Sec-Fetch-Site": "same-origin",
                "Priority": "u=0",
                "Pragma": "no-cache",
                "Cache-Control": "no-cache"
            },
            "referrer": "https://cliq.zoho.com/company/815958837/setup/availability_reports",
            "method": "GET",
            "mode": "cors"
        };
        
        const finalOptions = { ...defaultOptions, ...options };
        
        try {
            const response = await fetch(url, finalOptions);
            
            if (response.status === 400) {
                const text = await response.text();
                console.error(`Error 400 - URL: ${url}`);
                console.error(`Respuesta: ${text.substring(0, 200)}`);
                throw new Error(`HTTP 400: ${text.substring(0, 100)}`);
            }
            
            if (response.status === 429) { // Rate limiting
                if (retryCount < this.maxRetries) {
                    const waitTime = (retryCount + 1) * this.retryDelay;
                    console.warn(`⚠️ Rate limit alcanzado. Esperando ${waitTime/1000} segundos... (Intento ${retryCount + 1}/${this.maxRetries})`);
                    await this.sleep(waitTime);
                    return this.makeRequest(url, options, retryCount + 1);
                } else {
                    throw new Error(`Rate limit excedido después de ${this.maxRetries} reintentos`);
                }
            }
            
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            
            return await response.json();
            
        } catch (error) {
            if (retryCount < this.maxRetries && (error.message.includes('fetch') || error.message.includes('network'))) {
                console.warn(`⚠️ Error de red. Reintentando... (${retryCount + 1}/${this.maxRetries})`);
                await this.sleep(this.retryDelay);
                return this.makeRequest(url, options, retryCount + 1);
            }
            throw error;
        }
    }
    
    async getUsers() {
        console.log("📡 Obteniendo lista de usuarios...");
        console.log(`Token CSRF: ${this.cookieCT_CSRF_TOKEN ? "✅ Obtenido" : "❌ No obtenido"}`);
        
        // Versión 1: Intentar con el endpoint original que funcionaba
        let url = "https://cliq.zoho.com/company/815958837/adminapi/v2/users?limit=25&module=user";
        
        try {
            console.log(`Consultando: ${url}`);
            const data = await this.makeRequest(url);
            
            if (!data.data || data.data.length === 0) {
                console.warn("No se obtuvieron usuarios con el primer intento, probando método alternativo...");
                return await this.getUsersAlternative();
            }
            
            const users = data.data.map(user => ({
                zuid: user.zuid,
                display_name: user.display_name
            }));
            
            console.log(`✅ Usuarios obtenidos: ${users.length}`);
            return users;
            
        } catch (error) {
            console.error("Error obteniendo usuarios:", error.message);
            return await this.getUsersAlternative();
        }
    }
    
    async getUsersAlternative() {
        // Método alternativo: Obtener usuarios desde la UI de Zoho
        console.log("📡 Intentando método alternativo para obtener usuarios...");
        
        // A veces Zoho expone una API diferente
        const altUrls = [
            "https://cliq.zoho.com/company/815958837/api/users",
            "https://cliq.zoho.com/company/815958837/adminapi/v2/users/list",
            "https://cliq.zoho.com/company/815958837/setup/api/users"
        ];
        
        for (const url of altUrls) {
            try {
                console.log(`Probando: ${url}`);
                const data = await this.makeRequest(url);
                
                if (data && (data.data || data.users || Array.isArray(data))) {
                    let users = [];
                    if (data.data) users = data.data;
                    else if (data.users) users = data.users;
                    else if (Array.isArray(data)) users = data;
                    
                    if (users.length > 0) {
                        console.log(`✅ Usuarios obtenidos desde URL alternativa: ${users.length}`);
                        return users.map(user => ({
                            zuid: user.zuid || user.id || user.user_id,
                            display_name: user.display_name || user.name
                        }));
                    }
                }
            } catch (e) {
                console.log(`Falló: ${url}`);
            }
        }
        
        // Último recurso: Usar lista de usuarios desde localStorage si está disponible
        const cachedUsers = localStorage.getItem('zoho_users_cache');
        if (cachedUsers) {
            console.log("📦 Usando caché de usuarios del localStorage");
            return JSON.parse(cachedUsers);
        }
        
        console.error("❌ No se pudo obtener la lista de usuarios");
        return [];
    }
    
    async getUserAttendance(uid, name) {
        const url = `https://cliq.zoho.com/company/815958837/adminapi/v2/reports/attendance/users/${uid}?from=${this.dateStart}&to=${this.dateEnd}`;
        
        try {
            const data = await this.makeRequest(url);
            const records = [];
            
            if (data.data && Array.isArray(data.data)) {
                for (const dayData of data.data) {
                    if (dayData.entries && Array.isArray(dayData.entries)) {
                        for (const entry of dayData.entries) {
                            if (entry.checkin_time && entry.checkout_time) {
                                records.push({
                                    uid: uid,
                                    name: name,
                                    date: dayData.date,
                                    checkin: this.timeConverter(entry.checkin_time),
                                    checkout: this.timeConverter(entry.checkout_time),
                                    interval: ((entry.checkout_time - entry.checkin_time) / 3600000).toFixed(1)
                                });
                            }
                        }
                    }
                }
            }
            
            if (records.length > 0) {
                console.log(`  ✓ ${name}: ${records.length} registros`);
            } else {
                console.log(`  ○ ${name}: sin registros en el período`);
            }
            return records;
            
        } catch (error) {
            console.error(`  ✗ Error con ${name}:`, error.message);
            this.failedUsers.push({ uid, name, error: error.message });
            return [];
        }
    }
    
    async processAllUsers(users) {
        if (!users || users.length === 0) {
            console.warn("⚠️ No hay usuarios para procesar");
            return;
        }
        
        console.log("\n🔄 Procesando usuarios (SECUENCIALMENTE)...");
        console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
        
        for (let i = 0; i < users.length; i++) {

            // If i is multiple of 8, add a delay
            if (i % 8 === 0 && i > 0) {
                console.log("⏸️ Pausa de 1 minuto antes de continuar...");
                await this.sleep(60000); // 1 minute
            }

            const user = users[i];
            const progress = `[${i+1}/${users.length}]`;
            
            if (!user.zuid || !user.display_name) {
                console.warn(`${progress} ⚠️ Usuario inválido, saltando...`);
                continue;
            }
            
            console.log(`${progress} Procesando: ${user.display_name} (${user.zuid})`);
            
            const records = await this.getUserAttendance(user.zuid, user.display_name);
            this.allRecords.push(...records);
            
            // Actualizar CSV en tiempo real
            this.updateCSV();
            
            // Mostrar progreso cada 10 usuarios
            if ((i + 1) % 10 === 0 || i === users.length - 1) {
                console.log(`  📊 Progreso: ${this.allRecords.length} registros acumulados hasta ahora`);
            }
            
            // Pausa crucial entre usuarios para evitar rate limiting
            if (i < users.length - 1) {
                await this.sleep(this.delayBetweenRequests);
            }
        }
        
        console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
        console.log(`✅ Procesamiento completado!`);
        console.log(`  ✓ Usuarios exitosos: ${users.length - this.failedUsers.length}`);
        console.log(`  ✗ Usuarios fallidos: ${this.failedUsers.length}`);
        console.log(`  📊 Total registros: ${this.allRecords.length}`);
        
        if (this.failedUsers.length > 0) {
            console.log(`\n⚠️ Usuarios que fallaron (${this.failedUsers.length}):`);
            this.failedUsers.slice(0, 10).forEach(failed => {
                console.log(`  - ${failed.name} (${failed.uid}): ${failed.error}`);
            });
            if (this.failedUsers.length > 10) {
                console.log(`  ... y ${this.failedUsers.length - 10} más`);
            }
        }
    }
    
    updateCSV() {
        let csv = "UID,NAME,DATE,CHECKIN,CHECKOUT,INTERVAL\n";
        for (const record of this.allRecords) {
            csv += `"${record.uid}","${record.name}","${record.date}","${record.checkin}","${record.checkout}","${record.interval}"\n`;
        }
        this.Text = csv;
    }
    
    downloadCSV() {
        if (this.allRecords.length === 0) {
            console.warn("⚠️ No hay registros para descargar.");
            return;
        }
        
        const filename = `${new Date().toJSON().slice(0, 10)}_cliq_snapshot.csv`;
        const blob = new Blob([this.Text], { type: 'text/csv;charset=utf-8;' });
        
        if (window.navigator.msSaveOrOpenBlob) {
            window.navigator.msSaveOrOpenBlob(blob, filename);
        } else {
            const link = document.createElement('a');
            const url = URL.createObjectURL(blob);
            link.href = url;
            link.setAttribute('download', filename);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        }
        
        console.log(`\n📁 Archivo descargado: ${filename}`);
        console.log(`📊 Total de registros en CSV: ${this.allRecords.length}`);
    }
    
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    
    async run() {
        console.log("🚀 Iniciando generación de reporte de asistencia Zoho Cliq");
        console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
        
        // Verificar token
        if (!this.cookieCT_CSRF_TOKEN) {
            console.error("❌ No se pudo obtener el token CSRF.");
            console.log("💡 Solución: Asegúrate de estar logueado en Zoho Cliq y recarga la página.");
            return;
        }
        
        try {
            // Obtener usuarios
            const users = await this.getUsers();
            
            if (users.length === 0) {
                console.error("❌ No se encontraron usuarios.");
                console.log("\n💡 Posibles soluciones:");
                console.log("  1. Verifica que estás logueado en Zoho Cliq");
                console.log("  2. Recarga la página y vuelve a ejecutar el script");
                console.log("  3. Abre la página de 'Availability Reports' manualmente");
                console.log("  4. Ejecuta este comando para debug: ZohoAttendance.debug()");
                return;
            }
            
            // Cachear usuarios para futuras ejecuciones
            localStorage.setItem('zoho_users_cache', JSON.stringify(users));
            
            // Procesar usuarios secuencialmente
            await this.processAllUsers(users);
            
            // Descargar CSV
            if (this.allRecords.length > 0) {
                this.downloadCSV();
            } else {
                console.warn("⚠️ No se generó ningún registro de asistencia.");
                console.log("💡 Verifica que haya datos de checkin/checkout en las fechas especificadas.");
            }
            
        } catch (error) {
            console.error("❌ Error fatal:", error);
        }
    }
    
    async debug() {
        console.log("🔍 Información de depuración:");
        console.log(`Token CSRF: ${this.cookieCT_CSRF_TOKEN ? "✅ Presente" : "❌ Ausente"}`);
        console.log(`Fecha inicio: ${this.dateStart}`);
        console.log(`Fecha fin: ${this.dateEnd}`);
        console.log(`URL base: https://cliq.zoho.com/company/815958837/`);
        
        // Probar endpoint de usuarios
        try {
            const testUrl = "https://cliq.zoho.com/company/815958837/adminapi/v2/users?limit=5&module=user";
            console.log(`\nProbando endpoint: ${testUrl}`);
            const response = await fetch(testUrl, {
                credentials: "include",
                headers: {
                    "X-ZCSRF-TOKEN": "zchat_csrparam=" + this.cookieCT_CSRF_TOKEN
                }
            });
            console.log(`Status: ${response.status}`);
            if (response.ok) {
                const data = await response.json();
                console.log(`Usuarios encontrados: ${data.data ? data.data.length : 0}`);
            }
        } catch(e) {
            console.error("Error en prueba:", e);
        }
    }
}

// ============ EJECUCIÓN ============
const fetcher = new ZohoAttendanceFetcher();

// Exponer funciones globales para control manual
window.ZohoAttendance = {
    start: () => {
        const f = new ZohoAttendanceFetcher();
        f.run();
    },
    debug: () => {
        const f = new ZohoAttendanceFetcher();
        f.debug();
    },
    version: "2.1.0"
};

// Ejecutar automáticamente después de un pequeño retraso
setTimeout(() => {
    if (confirm("¿Deseas generar el reporte de asistencia? Esto puede tomar varios minutos dependiendo del número de usuarios.")) {
        fetcher.run();
    } else {
        console.log("Ejecución cancelada. Usa ZohoAttendance.start() cuando quieras comenzar.");
    }
}, 1000);

console.log("✅ Script listo. Comandos disponibles:");
console.log("  - ZohoAttendance.start()  → Iniciar generación de reporte");
console.log("  - ZohoAttendance.debug()  → Ejecutar diagnóstico");
