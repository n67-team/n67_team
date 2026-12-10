// Live link to the two ESP32 boards through an MQTT broker.
//
//   <prefix>/master/status  retained  {"state":"online"|"offline","ip":..,"rssi":..}
//   <prefix>/master/state   10 Hz     {"t","gx","gy","gz","ix","iy","iz","link"}
//   <prefix>/slave/status   retained  same as above
//   <prefix>/slave/state    10 Hz     {"t","m1":{counts,deg,rpm,tgt,pwm,kp,ki,kd,en,f},"m2":{...},"cid","ack"}
//   <prefix>/slave/cmd      website -> slave, NOT retained:  "ts,cid,motor,type,a,b,c*<hmac>"
//
// The only things a visitor can do are: type PID gains, set a target angle
// (Go / jog), and STOP. Each command is signed with HMAC-SHA256 using the
// control passcode, which is typed in the page and never stored or sent. The
// slave rejects anything that is not signed, too old, or replayed.

import { HW_CONFIG } from "./config.js";

const $ = (id) => document.getElementById(id);

const devices = {
    master: { status: null, ip: "", rssi: null, lastData: 0, data: null },
    slave:  { status: null, ip: "", rssi: null, lastData: 0, data: null }
};

const motors = [
    { n: 1, key: "m1", dataId: "hwM1Data", filled: false },
    { n: 2, key: "m2", dataId: "hwM2Data", filled: false }
];

let client = null;
let brokerState = "connecting";
let lastTs = 0;
let lastCid = 0;
let ctlMessage = null;       // { text, cls } shown under the passcode box

const ACK_TEXT = {
    ok:     ["green", "Command accepted"],
    badsig: ["red",   "Rejected: wrong passcode"],
    stale:  ["red",   "Rejected: the clocks differ by more than 30 s (check your computer's clock)"],
    replay: ["red",   "Rejected: command was not newer than the last one"],
    range:  ["red",   "Rejected by the slave: value out of range"],
    format: ["red",   "Rejected by the slave: unreadable command"],
    busy:   ["amber", "Slave is busy, try again"]
};


// ------------------------------------------------------------------
// Status badges and readings
// ------------------------------------------------------------------

function setBadge(el, cls, text) {
    el.className = "badge " + cls;
    el.textContent = text;
}

function describe(role, now) {

    const d = devices[role];

    if (brokerState !== "connected" && d.status === null) {
        return ["grey", "Unknown", "Waiting for the cloud connection..."];
    }
    if (d.status === null) {
        return ["grey", "Never seen", "No status received yet. Is the board powered and on WiFi?"];
    }
    if (d.status === "offline") {
        return ["red", "Offline", "Not connected to WiFi / cloud"];
    }

    const ageMs = d.lastData ? now - d.lastData : null;
    const bits = [];
    if (d.ip) bits.push("IP " + d.ip);
    if (d.rssi !== null) bits.push("WiFi " + d.rssi + " dBm");

    if (ageMs === null) {
        bits.push("waiting for data");
        return ["amber", "Online, no data", bits.join(" | ")];
    }
    if (ageMs > HW_CONFIG.staleMs) {
        bits.push("last data " + (ageMs / 1000).toFixed(0) + " s ago");
        return ["amber", "Online, no data", bits.join(" | ")];
    }
    bits.push("last data " + (ageMs / 1000).toFixed(1) + " s ago");
    return ["green", "Connected to WiFi", bits.join(" | ")];
}

function fmt(value, digits = 1) {
    return Number.isFinite(value) ? (value >= 0 ? "+" : "") + value.toFixed(digits) : "-";
}

function motorText(e) {
    const state = e.f ? "STOPPED (" + e.f + ")" : (e.en ? "holding target" : "motor off");
    return "angle  " + fmt(e.deg) + " deg   target " + (e.en ? fmt(e.tgt) : "-") +
        "\nspeed  " + fmt(e.rpm) + " rpm   output " + fmt(e.pwm, 0) + " %" +
        "\nPID    Kp " + e.kp.toFixed(2) + "  Ki " + e.ki.toFixed(2) + "  Kd " + e.kd.toFixed(2) +
        "\nstatus " + state;
}

function render() {

    const now = Date.now();

    const broker = $("hwBroker");
    if (brokerState === "connected") setBadge(broker, "green", "Cloud connected");
    else if (brokerState === "missing") setBadge(broker, "red", "MQTT library failed to load");
    else setBadge(broker, "amber", "Connecting to cloud...");

    for (const role of ["master", "slave"]) {
        const cap = role === "master" ? "Master" : "Slave";
        const [cls, text, info] = describe(role, now);
        setBadge($("hw" + cap + "Badge"), cls, text);
        $("hw" + cap + "Info").textContent = info;
    }

    const m = devices.master.data;
    $("hwMasterData").textContent = (m && devices.master.status !== "offline")
        ? "rate (deg/s)  x " + fmt(m.gx) + "  y " + fmt(m.gy) + "  z " + fmt(m.gz) +
          "\nangle (deg)   x " + fmt(m.ix) + "  y " + fmt(m.iy) + "  z " + fmt(m.iz) +
          "\nESP-NOW link to slave: " + (m.link ? "yes" : "no")
        : "-";

    const s = devices.slave.data;
    const slaveShown = s && devices.slave.status !== "offline";
    for (const motor of motors) {
        const e = slaveShown ? s[motor.key] : null;
        $(motor.dataId).textContent = e ? motorText(e) : "-";
    }

    updateControls();
}


// ------------------------------------------------------------------
// Controls (locked until a passcode is typed and the slave is online)
// ------------------------------------------------------------------

function controlsReady() {
    return brokerState === "connected" &&
           devices.slave.status === "online" &&
           $("ctlPass").value.length > 0;
}

function setCtlMessage(text, cls) {
    ctlMessage = text ? { text, cls } : null;
    updateControls();
}

function updateControls() {

    const ready = controlsReady();

    for (const id of ["stopAll"]) $(id).disabled = !ready;
    for (const motor of motors) {
        for (const base of ["kp", "ki", "kd", "tgt", "applyPid", "go", "jogMinus", "jogPlus"]) {
            $(base + motor.n).disabled = !ready;
        }
    }

    const el = $("ctlStatus");
    let text, cls;
    if (ctlMessage) {
        text = ctlMessage.text; cls = ctlMessage.cls;
    } else if (brokerState !== "connected") {
        text = "Waiting for the cloud connection..."; cls = "";
    } else if (devices.slave.status !== "online") {
        text = "Controls are off while the slave is not connected."; cls = "";
    } else if ($("ctlPass").value.length === 0) {
        text = "Controls are locked. Enter the passcode from the slave's config.h."; cls = "";
    } else {
        text = "Unlocked. Motors stay off until you press Go or a jog button."; cls = "";
    }
    el.textContent = text;
    el.className = "muted" + (cls ? " " + cls : "");
}

async function sign(message, passcode) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
        "raw", enc.encode(passcode), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
    return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sendCommand(motor, type, a = 0, b = 0, c = 0, label = type) {

    if (!client || !client.connected) {
        setCtlMessage("Not connected to the cloud.", "red");
        return;
    }
    if (!(window.crypto && window.crypto.subtle)) {
        setCtlMessage("This browser cannot sign commands (needs a secure https page).", "red");
        return;
    }

    lastTs = Math.max(Date.now(), lastTs + 1);        // strictly increasing, even across fast clicks
    const cid = Math.floor(Math.random() * 1e9) + 1;
    const message = [lastTs, cid, motor, type, a.toFixed(4), b.toFixed(4), c.toFixed(4)].join(",");
    const signature = await sign(message, $("ctlPass").value);

    lastCid = cid;
    setCtlMessage("Sending: " + label + "...", "amber");
    client.publish(HW_CONFIG.topicPrefix + "/slave/cmd", message + "*" + signature,
                   { qos: 0, retain: false });
}

function readGain(id, name) {
    const v = Number($(id).value);
    if ($(id).value.trim() === "" || !Number.isFinite(v) || v < 0 || v > HW_CONFIG.maxGain) {
        throw new Error(name + " must be a number from 0 to " + HW_CONFIG.maxGain);
    }
    return v;
}

function readTarget(n) {
    const v = Number($("tgt" + n).value);
    const lim = HW_CONFIG.limits[n];
    if ($("tgt" + n).value.trim() === "" || !Number.isFinite(v) || v < lim.min || v > lim.max) {
        throw new Error("Motor " + n + " target must be from " + lim.min + " to " + lim.max + " degrees");
    }
    return v;
}

function guarded(fn) {
    return async () => {
        try { await fn(); }
        catch (error) { setCtlMessage(error.message, "red"); }
    };
}

function jog(n, direction) {
    const lim = HW_CONFIG.limits[n];
    const e = devices.slave.data && devices.slave.data["m" + n];
    const field = Number($("tgt" + n).value);
    const base = e && e.en ? e.tgt : (e ? e.deg : (Number.isFinite(field) ? field : 0));
    const target = Math.min(lim.max, Math.max(lim.min, Math.round((base + direction * HW_CONFIG.jogStepDeg) * 10) / 10));
    $("tgt" + n).value = target;
    return sendCommand(n, "tgt", target, 0, 0, "motor " + n + " to " + target + " deg");
}

function wireControls() {

    $("ctlPass").addEventListener("input", () => { setCtlMessage(null); });

    $("stopAll").addEventListener("click", guarded(
        () => sendCommand(0, "stop", 0, 0, 0, "STOP")));

    for (const motor of motors) {
        const n = motor.n;

        $("applyPid" + n).addEventListener("click", guarded(() => {
            const kp = readGain("kp" + n, "Kp"), ki = readGain("ki" + n, "Ki"), kd = readGain("kd" + n, "Kd");
            return sendCommand(n, "pid", kp, ki, kd, "PID for motor " + n);
        }));

        $("go" + n).addEventListener("click", guarded(() => {
            const target = readTarget(n);
            return sendCommand(n, "tgt", target, 0, 0, "motor " + n + " to " + target + " deg");
        }));

        $("jogMinus" + n).addEventListener("click", guarded(() => jog(n, -1)));
        $("jogPlus" + n).addEventListener("click", guarded(() => jog(n, +1)));

        // Enter in a field does the natural thing
        for (const id of ["kp", "ki", "kd"]) {
            $(id + n).addEventListener("keydown", (ev) => { if (ev.key === "Enter") $("applyPid" + n).click(); });
        }
        $("tgt" + n).addEventListener("keydown", (ev) => { if (ev.key === "Enter") $("go" + n).click(); });
    }
}

// Fill the PID boxes with what the slave is really using (once, so typing is never overwritten)
function fillFromDevice(motor, e) {
    if (motor.filled) return;
    motor.filled = true;
    $("kp" + motor.n).value = e.kp;
    $("ki" + motor.n).value = e.ki;
    $("kd" + motor.n).value = e.kd;
    $("tgt" + motor.n).value = Math.round(e.deg);
}

function handleAck(msg) {
    if (!lastCid || msg.cid !== lastCid) return;
    const [cls, text] = ACK_TEXT[msg.ack] || ["amber", "Slave answered: " + msg.ack];
    lastCid = 0;
    setCtlMessage(text, cls);
}


// ------------------------------------------------------------------
// MQTT
// ------------------------------------------------------------------

export function initHardware({ onMotorAngle }) {

    try {

        wireControls();
        render();
        setInterval(render, 500);

        if (!window.mqtt) {
            brokerState = "missing";
            render();
            return;
        }

        const prefix = HW_CONFIG.topicPrefix;
        client = window.mqtt.connect(HW_CONFIG.brokerUrl, {
            clientId: "web-" + Math.random().toString(16).slice(2, 10),
            reconnectPeriod: 2000,
            connectTimeout: 8000,
            keepalive: 30
        });

        client.on("connect", () => {
            brokerState = "connected";
            client.subscribe([prefix + "/+/status", prefix + "/+/state"]);
            render();
        });
        client.on("reconnect", () => { brokerState = "connecting"; render(); });
        client.on("close",     () => { brokerState = "connecting"; render(); });
        client.on("error",     (e) => console.warn("MQTT error:", e && e.message));

        client.on("message", (topic, payload) => {

            const parts = topic.split("/");           // [prefix, role, kind]
            if (parts[0] !== prefix || parts.length !== 3) return;

            const role = parts[1];
            const kind = parts[2];
            const dev = devices[role];
            if (!dev) return;

            let msg;
            try { msg = JSON.parse(payload.toString()); } catch { return; }

            if (kind === "status") {
                dev.status = msg.state === "online" ? "online" : "offline";
                if (msg.ip) dev.ip = msg.ip;
                if (Number.isFinite(msg.rssi)) dev.rssi = msg.rssi;
            } else if (kind === "state") {
                dev.data = msg;
                dev.lastData = Date.now();
                // Seeing data means the board is up, even if its status message was missed.
                if (dev.status === null) dev.status = "online";

                if (role === "slave") {
                    for (const motor of motors) {
                        const e = msg[motor.key];
                        if (!e || !Number.isFinite(e.deg)) continue;
                        fillFromDevice(motor, e);
                        onMotorAngle(motor.n, e.deg);   // the 3D arm always mirrors the encoders
                    }
                    handleAck(msg);
                }
            }
            render();
        });

    } catch (error) {
        console.error("Hardware link failed to start:", error);
    }
}
