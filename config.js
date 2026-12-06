// Connection settings for the two ESP32 boards.
// topicPrefix must be identical to TOPIC_PREFIX in the firmware's config.h.
export const HW_CONFIG = {
    // Public MQTT broker over secure WebSocket (works from a https GitHub Pages site).
    brokerUrl: "wss://broker.hivemq.com:8884/mqtt",
    topicPrefix: "n67-4555bd1b61",
    // A board that says "online" but sends no data for this long is shown as "no data".
    staleMs: 3000
};
