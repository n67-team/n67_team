// Connection settings for the two ESP32 boards.
// topicPrefix must be identical to TOPIC_PREFIX in the firmware's config.h.
export const HW_CONFIG = {
    // Public MQTT broker over secure WebSocket (works from a https GitHub Pages site).
    brokerUrl: "wss://broker.hivemq.com:8884/mqtt",
    topicPrefix: "n67-4555bd1b61",
    // A board that says "online" but sends no data for this long is shown as "no data".
    staleMs: 3000,
    // Allowed target angles in degrees from the power-up position.
    // Keep equal to LIMIT_MIN_x / LIMIT_MAX_x in the slave firmware (it enforces them too).
    limits: { 1: { min: -180, max: 180 }, 2: { min: -90, max: 90 } },
    // Step of the - / + manual jog buttons, in degrees.
    jogStepDeg: 5,
    // Highest PID gain the page accepts (the firmware enforces the same limit).
    maxGain: 100
};
