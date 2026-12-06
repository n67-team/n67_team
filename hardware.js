// Live link to the two ESP32 boards through an MQTT broker.
//   <prefix>/master/status  retained  {"state":"online"|"offline","ip":..,"rssi":..}
//   <prefix>/master/state   10 Hz     {"t","gx","gy","gz","ix","iy","iz","link"}
//   <prefix>/slave/status   retained  same as above
//   <prefix>/slave/state    10 Hz     {"t","m1":{"counts","deg","rpm"},"m2":{...}}
// "offline" is published by the broker itself (MQTT last will) when a board
// drops off WiFi or loses power, so the badge turns red within ~15 seconds.

import { HW_CONFIG } from "./config.js";

const $ = (id) => document.getElementById(id);

const devices = {
    master: { status: null, ip: "", rssi: null, lastData: 0, data: null },
    slave:  { status: null, ip: "", rssi: null, lastData: 0, data: null }
};

// One entry per JGA motor: encoder angle shown = reported angle - zero.
const motors = [
    { key: "m1", zero: 0, last: null, dataId: "hwM1Data", driveId: "hwDrive1", zeroId: "hwZero1" },
    { key: "m2", zero: 0, last: null, dataId: "hwM2Data", driveId: "hwDrive2", zeroId: "hwZero2" }
];

let brokerState = "connecting";

function wrap180(angle) {
    return ((((angle + 180) % 360) + 360) % 360) - 180;
}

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
        $(motor.dataId).textContent = e
            ? "angle  " + fmt(e.deg - motor.zero) + " deg" +
              "\nspeed  " + fmt(e.rpm) + " rpm" +
              "\ncounts " + e.counts
            : "-";
    }
}

export function initHardware({ onMotorAngle }) {

    try {

        render();
        setInterval(render, 500);

        for (const motor of motors) {
            $(motor.zeroId).addEventListener("click", () => {
                if (motor.last !== null) motor.zero = motor.last;
                render();
            });
        }

        if (!window.mqtt) {
            brokerState = "missing";
            render();
            return;
        }

        const prefix = HW_CONFIG.topicPrefix;
        const client = window.mqtt.connect(HW_CONFIG.brokerUrl, {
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
                    motors.forEach((motor, index) => {
                        const e = msg[motor.key];
                        if (!e || !Number.isFinite(e.deg)) return;
                        motor.last = e.deg;
                        if ($(motor.driveId).checked) {
                            onMotorAngle(index + 1, wrap180(e.deg - motor.zero));
                        }
                    });
                }
            }
            render();
        });

    } catch (error) {
        console.error("Hardware link failed to start:", error);
    }
}
