#include <BH1750.h>
#include <DHT.h>
#include <cstdlib>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <esp_ota_ops.h>
#include <time.h>
#include <esp_sntp.h>

#include "DeviceConfig.h"
#include "EnrollmentClient.h"
#include "FirmwareRecoveryPolicy.h"
#include "OtaUpdater.h"
#include "OtaUpdaterEsp32.h"
#include "OtaState.h"
#include "ReadingBuffer.h"
#include "SetupPortal.h"
#include "FirmwareProfile.h"
#include "ShadowInterval.h"
#define DHTPIN 26
#define DHTTYPE DHT22
#define I2C_SDA_PIN 18
#define I2C_SCL_PIN 19
#define BOOT_PIN 0

#ifndef INTERVALO_CAPTURA_MS
#define INTERVALO_CAPTURA_MS 10000
#endif

constexpr unsigned long kWifiTimeoutMs = 15000;
constexpr unsigned long kMqttRetryMs = 3000;
constexpr unsigned long kWifiRetryMs = 5000;
constexpr unsigned long kReadyDisplayMs = 8000;
constexpr unsigned long kBootHoldMs = 3000;
constexpr unsigned long kNtpTimeoutMs = 10000;
constexpr unsigned long kNtpRetryMs = 60000;
constexpr unsigned long kHeapLogIntervalMs = 30000;
constexpr time_t kValidEpoch = 1700000000;
constexpr size_t kReadingBufferCapacity = 360;
constexpr size_t kForwardBatchSize = 1;
constexpr char kFirmwareVersion[] = "1.2.0";

enum class Mode { provisioning, connectingWifi, verifyingMqtt, readyDisplay, running };
enum class NtpState { idle, primary, secondary, retryWait, synced };

DeviceConfig config;
Mode mode = Mode::provisioning;
DHT dht(DHTPIN, DHTTYPE);
BH1750 lightMeter(0x23);  // ADDR sin conectar = 0x23
bool lightOk = false;
WiFiClientSecure wifiClient;
PubSubClient mqtt(wifiClient);
String apName;
bool configNeedsSave = true;
bool bootActionConsumed = false;
unsigned long bootPressedAt = 0;
unsigned long wifiStartedAt = 0;
unsigned long mqttVerifyStartedAt = 0;
unsigned long readySince = 0;
unsigned long lastWifiRetryAt = 0;
unsigned long lastMqttRetryAt = 0;
unsigned long lastCaptureAt = 0;
unsigned long wifiLostAt = 0;
unsigned long ntpStartedAt = 0;
unsigned long lastNtpRetryAt = 0;
uint32_t syncAnchorMillis = 0;
uint32_t syncAnchorEpoch = 0;
unsigned long nextEnrollmentAt = 0;
unsigned long lastHeapLogAt = 0;
uint8_t enrollmentAttempts = 0;
bool ntpReady = false;
bool hasSyncAnchor = false;
volatile bool ntpSyncObservedThisBoot = false;
NtpState ntpState = NtpState::idle;
MqttRecoveryState recoveryState;
FirmwareRecoveryPolicy recoveryPolicy(recoveryState);
bool recoveryEnrollmentPending = false;
ReadingBuffer<kReadingBufferCapacity> readingBuffer;
uint32_t intervaloCapturaMs = INTERVALO_CAPTURA_MS;
uint32_t shadowAppliedVersion = 0;
uint32_t shadowRejectedVersion = 0;
String shadowClientId;
String pendingShadowTopic;
String pendingShadowPayload;
bool pendingShadowReport = false;
PreferencesOtaStateStorage otaStateStorage;
OtaState otaState(otaStateStorage);
bool otaStateLoaded = false;
bool backendVerificadoEsteArranque = false;
bool otaImagePendingVerification = false;
uint32_t otaVerificationStartedAt = 0;
OtaBootDecision otaBootDecision = OtaBootDecision::NoAction;

struct OtaWorkState {
  bool active = false;
  bool download = false;
  bool hasReason = false;
  bool cleanupPending = false;
  OtaDesiredDecision desired;
  int clientId = 0;
  OtaResult result = OtaResult::None;
  OtaReason reason = OtaReason::VersionInvalid;
  std::string reportPayload;
};

OtaWorkState otaWork;

void beginWifi();
bool pollNtpSync();
void captureReading();
void processOtaWork();
void processOtaBootRecovery();
bool publishOtaReport(int clientId,
                      uint64_t version,
                      const std::string& firmware,
                      OtaResult result,
                      const OtaReason* reason);

void onNtpTimeSync(struct timeval* synchronizedAt) {
  (void)synchronizedAt;
  ntpSyncObservedThisBoot = true;
}

bool otaHealthConditionsSatisfied(bool reportPublished) {
#ifdef ECOTRACK_TEST_NEVER_HEALTHY
  (void)reportPublished;
  return false;
#else
  return isOtaHealthy(WiFi.status() == WL_CONNECTED,
                      backendVerificadoEsteArranque,
                      mqtt.connected(),
                      reportPublished);
#endif
}

bool hasMqttCredentials() {
  return config.mqttEnrolled && !config.mqttUser.isEmpty() &&
         !config.mqttPassword.isEmpty() &&
         !config.mqttHost.isEmpty() && config.mqttPort != 0;
}

bool saveRecoveryState() {
  if (saveMqttRecoveryState(recoveryState)) return true;
  Serial.println("No se pudo guardar el estado de recuperacion");
  return false;
}

void handleNonConclusiveEvent() {
  const bool hadRejectState =
      recoveryState.authRejectCount != 0 || recoveryState.lastRejectEpoch != 0;
  recoveryPolicy.onNonConclusiveEvent();
  if (hadRejectState) saveRecoveryState();
}

bool validEpochNow(time_t& now) {
  now = time(nullptr);
  return ntpReady && now > kValidEpoch;
}

bool isMqttAuthenticationReject(int state) {
  return state == MQTT_CONNECT_BAD_CREDENTIALS ||
         state == MQTT_CONNECT_UNAUTHORIZED;
}

void handleMqttAuthenticationReject() {
  time_t now = 0;
  if (!validEpochNow(now)) {
    handleNonConclusiveEvent();
    pollNtpSync();
    return;
  }
  if (!recoveryPolicy.recordAuthReject(now, true)) {
    saveRecoveryState();
    return;
  }
  if (!recoveryPolicy.canReenroll(now, true)) {
    saveRecoveryState();
    setupPortalStatus("MQTT_REENROLL_LIMIT");
    Serial.println("Limite horario de re-enrolamiento alcanzado");
    return;
  }
  config.mqttUser = "";
  config.mqttPassword = "";
  config.mqttEnrolled = false;
  recoveryEnrollmentPending = true;
  configNeedsSave = true;
  saveRecoveryState();
  Serial.println("Credenciales MQTT descartadas; se reintentara el enrolamiento");
  mode = Mode::verifyingMqtt;
}

String shadowDesiredSubscriptionTopic() {
  if (config.deviceId.isEmpty()) return "";
  return "ecotrack/+/" + config.deviceId + "/shadow/desired";
}

String otaDesiredSubscriptionTopic() {
  if (config.deviceId.isEmpty()) return "";
  return "ecotrack/+/" + config.deviceId + "/ota/desired";
}

String isoUtcTimestamp(time_t epoch) {
  struct tm utcTime = {};
  if (!gmtime_r(&epoch, &utcTime)) return "";
  char timestamp[25] = {};
  strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", &utcTime);
  return String(timestamp);
}

String buildShadowReportedPayload(int value,
                                  int version,
                                  const char* result,
                                  const char* reason) {
  String payload = "{\"key\":\"measurement_interval\",\"value\":";
  payload += String(value);
  payload += ",\"version\":";
  payload += String(version);
  payload += ",\"result\":\"";
  payload += result;
  payload += "\"";
  if (reason != nullptr) {
    payload += ",\"reason\":\"";
    payload += reason;
    payload += "\"";
  }
  time_t now = time(nullptr);
  if (ntpReady && now > kValidEpoch) {
    const String timestamp = isoUtcTimestamp(now);
    if (!timestamp.isEmpty()) {
      payload += ",\"reportedAt\":\"";
      payload += timestamp;
      payload += "\"";
    }
  }
  payload += "}";
  return payload;
}

bool enqueueShadowReport(int value,
                         int version,
                         const char* result,
                         const char* reason) {
  if (shadowClientId.isEmpty()) return false;
  pendingShadowTopic =
      "ecotrack/" + shadowClientId + "/" + config.deviceId + "/shadow/reported";
  pendingShadowPayload =
      buildShadowReportedPayload(value, version, result, reason);
  pendingShadowReport = true;
  return true;
}

void retryPendingShadowReport() {
  if (!pendingShadowReport || !mqtt.connected()) return;
  if (mqtt.publish(pendingShadowTopic.c_str(), pendingShadowPayload.c_str())) {
    pendingShadowReport = false;
    Serial.println("Reporte shadow publicado: " + pendingShadowPayload);
  } else {
    Serial.println("Reporte shadow pendiente; se reintentara");
  }
}

void enqueuePersistedAppliedReport() {
  if (!shadowClientId.isEmpty() && shadowAppliedVersion > 0) {
    enqueueShadowReport(static_cast<int>(intervaloCapturaMs / 1000),
                        static_cast<int>(shadowAppliedVersion),
                        "applied",
                        nullptr);
  }
}

void mqttMessageCallback(char* topic, byte* payload, unsigned int length) {
  std::string ownDeviceId = config.deviceId.c_str();
  std::string topicText(topic);
  std::string clientId;
  if (parseOtaDesiredTopic(topicText, ownDeviceId, clientId)) {
    if (length == 0) {
      Serial.println("Desired OTA retenido vacio ignorado");
      return;
    }
    if (!otaStateLoaded) {
      Serial.println("Desired OTA ignorado: estado OTA no disponible");
      return;
    }
    if (otaImagePendingVerification &&
        otaBootDecision == OtaBootDecision::NoAction) {
      Serial.println("Desired OTA ignorado: estado de boot OTA inconsistente");
      return;
    }
    if (otaWork.active) {
      Serial.println("Desired OTA ignorado mientras hay un trabajo activo");
      return;
    }

    std::string json(reinterpret_cast<const char*>(payload), length);
    OtaDesiredDecision desired = decideOtaDesired(
        json, otaState.data().lastHandledVersion, kFirmwareVersion);
    if (desired.decision == OtaDecision::Ignore) {
      Serial.println("Desired OTA invalido, duplicado o antiguo ignorado");
      return;
    }
    if (desired.decision == OtaDecision::Reject &&
        desired.reason == OtaReason::FirmwareInvalid) {
      Serial.println("Desired OTA con firmware invalido; no se publicara reporte");
      return;
    }

    int parsedClientId = 0;
    if (!parsePositiveClientId(clientId, parsedClientId)) {
      Serial.println("Desired OTA con cliente invalido");
      return;
    }

    otaWork = OtaWorkState{};
    otaWork.active = true;
    otaWork.desired = desired;
    otaWork.clientId = parsedClientId;
    if (desired.decision == OtaDecision::Reject) {
      otaWork.result = OtaResult::Rejected;
      otaWork.reason = desired.reason;
      otaWork.hasReason = true;
      otaWork.reportPayload =
          buildOtaDesiredRejectionPayload(desired, json, kFirmwareVersion);
      if (otaWork.reportPayload.empty()) {
        otaWork = OtaWorkState{};
        Serial.println("No se pudo construir el reporte rejected de OTA");
      }
    } else if (desired.decision == OtaDecision::Applied ||
               desired.decision == OtaDecision::RepeatApplied) {
      otaWork.result = OtaResult::Applied;
    } else if (desired.decision == OtaDecision::Download) {
      otaWork.download = true;
      otaWork.result = OtaResult::Downloading;
    } else {
      otaWork = OtaWorkState{};
      Serial.println("Decision OTA no soportada");
    }
    return;
  }

  if (length == 0) {
    Serial.println("Desired shadow vacio ignorado");
    return;
  }

  if (!parseShadowDesiredTopic(topicText, ownDeviceId, clientId)) {
    Serial.println("Topic shadow no corresponde al dispositivo o cliente");
    return;
  }

  std::string json(reinterpret_cast<const char*>(payload), length);
  ShadowDesired desired{};
  parseDesiredJson(json, desired);
  if (!desired.jsonValid) {
    Serial.println("Desired shadow con JSON invalido");
    return;
  }
  if (!desired.keyValid) {
    Serial.println("Desired shadow con key invalida");
    return;
  }

  if (shadowClientId != clientId.c_str()) {
    shadowClientId = clientId.c_str();
    shadowAppliedVersion = 0;
    shadowRejectedVersion = 0;
    saveShadowClientId(shadowClientId);
  }

  if (!desired.versionInteger || desired.version <= 0) {
    Serial.println("Desired shadow con version invalida");
    return;
  }
  if (!desired.valueInteger) {
    Serial.println("Desired shadow con value invalido");
    return;
  }

  const ShadowDecision decision = decideShadowDesired(
      desired.value,
      desired.version,
      static_cast<int>(shadowAppliedVersion),
      static_cast<int>(intervaloCapturaMs / 1000),
      static_cast<int>(shadowRejectedVersion));

  if (decision == ShadowDecision::IgnoreOld ||
      decision == ShadowDecision::Ignore) {
    Serial.println("Desired shadow duplicado o antiguo ignorado");
    return;
  }
  if (decision == ShadowDecision::RejectValue) {
    shadowRejectedVersion = static_cast<uint32_t>(desired.version);
    saveShadowRejected(shadowRejectedVersion, shadowClientId);
    enqueueShadowReport(desired.value,
                        desired.version,
                        "rejected",
                        "fuera_de_rango");
    Serial.println("Desired shadow rechazado por fuera de rango");
    return;
  }
  if (decision == ShadowDecision::RejectVersion) {
    Serial.println("Desired shadow con version invalida");
    return;
  }
  if (decision == ShadowDecision::RepeatApplied) {
    enqueueShadowReport(desired.value,
                        desired.version,
                        "applied",
                        nullptr);
    retryPendingShadowReport();
    return;
  }

  const uint32_t appliedInterval = static_cast<uint32_t>(desired.value);
  if (!saveShadowApplied(appliedInterval,
                         static_cast<uint32_t>(desired.version),
                         shadowClientId)) {
    Serial.println("No se pudo persistir el intervalo aplicado");
    return;
  }
  intervaloCapturaMs = appliedInterval * 1000UL;
  shadowAppliedVersion = static_cast<uint32_t>(desired.version);
  shadowRejectedVersion = 0;
  enqueueShadowReport(desired.value,
                      desired.version,
                      "applied",
                      nullptr);
  Serial.println("Desired shadow aplicado: " +
                 String(appliedInterval) + " s");
}

bool publishOtaPayload(int clientId, const std::string& payload) {
  if (clientId <= 0 || !mqtt.connected() || payload.empty()) return false;
  const String topic = "ecotrack/" + String(clientId) + "/" +
      config.deviceId + "/ota/reported";
  if (!mqtt.publish(topic.c_str(), payload.c_str(), false)) {
    Serial.println("Reporte OTA pendiente; se reintentara");
    return false;
  }
  return true;
}

bool publishOtaReport(int clientId,
                      uint64_t version,
                      const std::string& firmware,
                      OtaResult result,
                      const OtaReason* reason) {
  const std::string payload = reason == nullptr
      ? buildOtaReportedPayload(version, firmware, kFirmwareVersion, result)
      : buildOtaReportedPayload(version, firmware, kFirmwareVersion, *reason);
  if (payload.empty()) {
    Serial.println("No se pudo construir el reporte OTA");
    return false;
  }
  return publishOtaPayload(clientId, payload);
}

void processOtaWork() {
  if (!otaWork.active || !otaStateLoaded || mode != Mode::running ||
      otaImagePendingVerification ||
      otaBootDecision != OtaBootDecision::NoAction) {
    return;
  }

  if (otaWork.download) {
    if (!mqtt.connected()) return;
    const std::string downloading = buildOtaReportedPayload(
        otaWork.desired.version,
        otaWork.desired.firmware,
        kFirmwareVersion,
        OtaResult::Downloading);
    if (!publishOtaPayload(otaWork.clientId, downloading)) return;
    mqtt.loop();
    mqtt.disconnect();

    Esp32OtaDownloadSource source(config);
    Esp32OtaUpdateTarget target;
    Esp32OtaSha256 sha256;
    const OtaUpdateResult outcome = runOtaUpdate(
        otaWork.desired, otaWork.clientId, source, target, sha256, otaState);
    if (outcome.success) {
      Serial.println("OTA verificada y activada; reiniciando");
      delay(100);
      ESP.restart();
      return;
    }

    if (outcome.pendingCleanupFailed) {
      otaWork.cleanupPending = true;
      Serial.println("No se pudo limpiar el estado pendiente de OTA");
    }
    otaWork.download = false;
    otaWork.reason = outcome.reason;
    otaWork.result = otaResultForReason(outcome.reason);
    otaWork.hasReason = true;
    if (otaWork.result == OtaResult::None) {
      Serial.println("OTA fallo con una razon no reportable");
      return;
    }
    Serial.printf("OTA fallo: %s\n", otaReasonToString(outcome.reason));
    return;
  }

  if (!mqtt.connected()) return;
  if (otaWork.cleanupPending) {
    if (!otaState.clearPending()) {
      Serial.println("No se pudo limpiar el estado pendiente de OTA");
      return;
    }
    otaWork.cleanupPending = false;
  }

  const std::string payload = otaWork.reportPayload.empty()
      ? (otaWork.hasReason
             ? buildOtaReportedPayload(
                   otaWork.desired.version,
                   otaWork.desired.firmware,
                   kFirmwareVersion,
                   otaWork.reason)
             : buildOtaReportedPayload(
                   otaWork.desired.version,
                   otaWork.desired.firmware,
                   kFirmwareVersion,
                   otaWork.result))
      : otaWork.reportPayload;
  if (!publishOtaPayload(otaWork.clientId, payload)) return;
  if (!otaState.markHandled(
          static_cast<uint32_t>(otaWork.desired.version), otaWork.result)) {
    Serial.println("No se pudo persistir la version OTA procesada");
    return;
  }
  otaWork = OtaWorkState{};
}

void processOtaBootRecovery() {
  if (!otaStateLoaded) return;
  const bool needsHealthCheck =
      otaBootDecision == OtaBootDecision::CheckHealth ||
      otaBootDecision ==
          OtaBootDecision::CheckHealthAndMarkValidWithoutReport;
  if (needsHealthCheck &&
      isOtaVerificationExpired(otaVerificationStartedAt, millis())) {
    const esp_err_t rollbackResult =
        esp_ota_mark_app_invalid_rollback_and_reboot();
    if (rollbackResult == ESP_OK) {
      Serial.println("Rollback OTA solicitado por vencimiento de salud");
    } else {
      Serial.printf("No se pudo iniciar rollback OTA: %d\n",
                    static_cast<int>(rollbackResult));
    }
    return;
  }

  switch (otaBootDecision) {
    case OtaBootDecision::CheckHealth: {
      if (WiFi.status() != WL_CONNECTED ||
          !backendVerificadoEsteArranque || !mqtt.connected()) {
        return;
      }
      const uint32_t version = otaState.data().pendingVersion;
      const std::string firmware = otaState.data().pendingFirmware;
      const bool reportPublished = publishOtaReport(
          otaState.data().clientId,
          version,
          firmware,
          OtaResult::Applied,
          nullptr);
      if (!otaHealthConditionsSatisfied(reportPublished)) {
        return;
      }
      const esp_err_t validResult =
          esp_ota_mark_app_valid_cancel_rollback();
      if (validResult != ESP_OK) {
        Serial.printf("No se pudo marcar valida la imagen OTA: %d\n",
                      static_cast<int>(validResult));
        return;
      }
      otaImagePendingVerification = false;
      otaBootDecision = OtaBootDecision::Applied;
      if (!otaState.markHandled(version, OtaResult::Applied)) {
        Serial.println("No se pudo persistir la version OTA aplicada");
        return;
      }
      if (!otaState.clearPending()) {
        Serial.println("No se pudo limpiar el estado pendiente de OTA");
        return;
      }
      otaBootDecision = OtaBootDecision::NoAction;
      return;
    }

    case OtaBootDecision::CheckHealthAndMarkValidWithoutReport: {
      if (!otaHealthConditionsSatisfied(true)) {
        return;
      }
      const esp_err_t validResult =
          esp_ota_mark_app_valid_cancel_rollback();
      if (validResult != ESP_OK) {
        Serial.printf("No se pudo marcar valida la imagen OTA: %d\n",
                      static_cast<int>(validResult));
        return;
      }
      otaImagePendingVerification = false;
      otaBootDecision = OtaBootDecision::NoAction;
      return;
    }

    case OtaBootDecision::RollbackFailed: {
      if (!mqtt.connected()) return;
      const uint32_t version = otaState.data().pendingVersion;
      const std::string firmware = otaState.data().pendingFirmware;
      const OtaReason reason = OtaReason::UnhealthyAfterBoot;
      if (!publishOtaReport(otaState.data().clientId,
                            version,
                            firmware,
                            OtaResult::Failed,
                            &reason)) {
        return;
      }
      if (!otaState.markHandled(version, OtaResult::Failed)) {
        Serial.println("No se pudo persistir el rollback OTA");
        return;
      }
      if (!otaState.clearPending()) {
        Serial.println("No se pudo limpiar el estado pendiente de OTA");
        return;
      }
      otaBootDecision = OtaBootDecision::NoAction;
      return;
    }

    case OtaBootDecision::Applied: {
      if (!mqtt.connected()) return;
      const uint32_t version = otaState.data().pendingVersion;
      const std::string firmware = otaState.data().pendingFirmware;
      if (!publishOtaReport(otaState.data().clientId,
                            version,
                            firmware,
                            OtaResult::Applied,
                            nullptr)) {
        return;
      }
      if (!otaState.markHandled(version, OtaResult::Applied)) {
        Serial.println("No se pudo persistir la version OTA aplicada");
        return;
      }
      if (!otaState.clearPending()) {
        Serial.println("No se pudo limpiar el estado pendiente de OTA");
        return;
      }
      otaBootDecision = OtaBootDecision::NoAction;
      return;
    }

    case OtaBootDecision::NoAction:
      // Imagen pendiente con running distinto de pendingFirmware: no hay acción segura.
      return;
  }
}

uint16_t enrollmentJitterMs() {
  return static_cast<uint16_t>(random(0, 15000));
}

void logHeap(const char* etiqueta) {
  Serial.printf("HEAP %s libre=%u min=%u\n", etiqueta, ESP.getFreeHeap(),
                ESP.getMinFreeHeap());
}

void startNtpAttempt(NtpState state) {
  const char* server = state == NtpState::secondary
      ? "time.cloudflare.com"
      : "pool.ntp.org";
  // Arduino-ESP32 configTime stops the active SNTP client before replacing
  // its configured server and restarting it. Passing one hostname here makes
  // the primary/secondary order explicit.
  configTime(0, 0, server);
  ntpState = state;
  ntpStartedAt = millis();
  Serial.printf("Intentando sincronizacion NTP con %s\n", server);
}

void beginNtpSync() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (ntpReady && time(nullptr) > kValidEpoch) {
    // Keep the already trusted clock while SNTP refreshes it in the background.
    configTime(0, 0, "pool.ntp.org");
    ntpState = NtpState::synced;
    Serial.println("Reloj previamente sincronizado; resincronizacion NTP en segundo plano");
    return;
  }
  ntpReady = false;
  ntpState = NtpState::idle;
  setupPortalStatus("NTP_SYNCING");
  startNtpAttempt(NtpState::primary);
}

bool pollNtpSync() {
  time_t now = time(nullptr);
  if (ntpReady && now <= kValidEpoch) {
    ntpReady = false;
    ntpState = NtpState::idle;
  }
  if (ntpState == NtpState::idle && WiFi.status() == WL_CONNECTED) {
    startNtpAttempt(NtpState::primary);
  }
  now = time(nullptr);
  if (ntpSyncObservedThisBoot && now > kValidEpoch) {
    if (!ntpReady) {
      Serial.println("Hora NTP sincronizada");
      syncAnchorEpoch = static_cast<uint32_t>(now);
      syncAnchorMillis = millis();
      hasSyncAnchor = true;
    }
    ntpReady = true;
    ntpState = NtpState::synced;
    lastNtpRetryAt = 0;
    return true;
  }

  const unsigned long nowMillis = millis();
  if (ntpState == NtpState::primary &&
      nowMillis - ntpStartedAt >= kNtpTimeoutMs) {
    Serial.println("NTP primario pool.ntp.org fallo o excedio 10 s; probando respaldo");
    startNtpAttempt(NtpState::secondary);
  } else if (ntpState == NtpState::secondary &&
             nowMillis - ntpStartedAt >= kNtpTimeoutMs) {
    Serial.println("NTP respaldo time.cloudflare.com fallo o excedio 10 s");
    ntpState = NtpState::retryWait;
    lastNtpRetryAt = nowMillis;
    setupPortalStatus("NTP_FAIL");
    Serial.println("Reintento NTP programado en 60 s; las capturas siguen activas");
  } else if (ntpState == NtpState::retryWait &&
             nowMillis - lastNtpRetryAt >= kNtpRetryMs) {
    startNtpAttempt(NtpState::primary);
  }
  return ntpReady && now > kValidEpoch;
}

void printMqttFailure(const char* prefix) {
  char tlsError[128] = {};
  const int tlsErrorCode = wifiClient.lastError(tlsError, sizeof(tlsError));
  Serial.printf("%s (mqtt.state=%d, client.lastError=%d", prefix, mqtt.state(), tlsErrorCode);
  if (tlsError[0] != '\0') Serial.printf(": %s", tlsError);
  Serial.println(")");
}

void enterProvisioning() {
  if (mqtt.connected()) mqtt.disconnect();
  mode = Mode::provisioning;
  if (startSetupPortal(apName, config, beginWifi)) {
    setupPortalStatus("READY");
    Serial.println("Red de configuracion: " + apName);
    Serial.println("Abrir http://192.168.4.1/ desde esa red");
  } else {
    Serial.println("No se pudo iniciar la red de configuracion");
  }
}

void beginWifi() {
  if (setupPortalActive()) configNeedsSave = true;
  if (mqtt.connected()) mqtt.disconnect();
  WiFi.mode(setupPortalActive() ? WIFI_AP_STA : WIFI_STA);
  WiFi.disconnect();
  WiFi.begin(config.ssid.c_str(), config.wifiPassword.c_str());
  wifiStartedAt = millis();
  mode = Mode::connectingWifi;
  setupPortalStatus("WIFI_CONNECTING");
  Serial.println("Probando WiFi...");
}

void pollConnectingWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    lastMqttRetryAt = 0;
    mqttVerifyStartedAt = millis();
    mode = Mode::verifyingMqtt;
    beginNtpSync();
    Serial.println("WiFi conectado. Probando MQTT...");
  } else if (millis() - wifiStartedAt >= kWifiTimeoutMs) {
    handleNonConclusiveEvent();
    WiFi.disconnect();
    enterProvisioning();
    setupPortalStatus("WIFI_FAIL");
    Serial.println("WiFi no conecto; revisar datos en el formulario");
  }
}

void pollVerifyingMqtt() {
  if (WiFi.status() != WL_CONNECTED) {
    handleNonConclusiveEvent();
    enterProvisioning();
    setupPortalStatus("WIFI_FAIL");
    return;
  }

  // Sensor acquisition must continue even if initial NTP synchronization is
  // delayed; MQTT/TLS remains gated below until the clock is trustworthy.
  captureReading();
  if (!pollNtpSync()) {
    return;
  }

#ifdef ECOTRACK_DEV_PORTAL
  if (!config.mqttUser.isEmpty() && !config.mqttPassword.isEmpty() &&
      !config.mqttHost.isEmpty()) {
    config.mqttEnrolled = true;
  }
#endif

  if (shouldProbeBackendForOta(otaImagePendingVerification,
                               hasMqttCredentials(),
                               backendVerificadoEsteArranque)) {
    if (nextEnrollmentAt != 0 && millis() < nextEnrollmentAt) return;
    if (verifyEnrollmentBackend(config)) {
      backendVerificadoEsteArranque = true;
      enrollmentAttempts = 0;
      nextEnrollmentAt = 0;
    } else {
      enrollmentAttempts = min<uint8_t>(enrollmentAttempts + 1, 8);
      nextEnrollmentAt = millis() +
          enrollmentBackoffMs(enrollmentAttempts, enrollmentJitterMs());
      setupPortalStatus("OTA_BACKEND_RETRY");
      Serial.println("No se pudo verificar el backend; se reintentara");
      return;
    }
  }

  if (!hasMqttCredentials()) {
    if (nextEnrollmentAt != 0 && millis() < nextEnrollmentAt) return;
    EnrollmentResponse enrollment;
    if (enrollDevice(config, enrollment) == EnrollmentResult::success) {
      config.mqttUser = enrollment.mqttUser;
      config.mqttPassword = enrollment.mqttPassword;
      config.mqttHost = enrollment.mqttHost;
      config.mqttPort = enrollment.mqttPort;
      config.mqttEnrolled = true;
      configNeedsSave = true;
      enrollmentAttempts = 0;
      nextEnrollmentAt = 0;
      backendVerificadoEsteArranque = true;
      if (recoveryEnrollmentPending) {
        time_t now = 0;
        if (validEpochNow(now) && recoveryPolicy.recordReenrollment(now, true)) {
          recoveryPolicy.onReenrollmentSucceeded();
          saveRecoveryState();
        }
        recoveryEnrollmentPending = false;
      }
      setupPortalStatus("MQTT_ENROLLED");
    } else {
      enrollmentAttempts = min<uint8_t>(enrollmentAttempts + 1, 8);
      nextEnrollmentAt = millis() +
                        enrollmentBackoffMs(enrollmentAttempts, enrollmentJitterMs());
      setupPortalStatus("ENROLLMENT_RETRY");
      Serial.println("No se pudo enrolar el dispositivo; se reintentara");
      return;
    }
  }

  mqtt.setServer(config.mqttHost.c_str(), config.mqttPort);
  if (lastMqttRetryAt != 0 &&
      millis() - lastMqttRetryAt < kMqttRetryMs) {
    return;
  }

  lastMqttRetryAt = millis();

#ifdef ECOTRACK_DEV_PORTAL
  const bool mqttConnected = mqtt.connect(config.deviceId.c_str(),
                                          config.mqttUser.c_str(),
                                          config.mqttPassword.c_str());
#else
  const bool mqttConnected = mqtt.connect(config.deviceId.c_str(),
                                          config.mqttUser.c_str(),
                                          config.mqttPassword.c_str());
#endif
  if (!mqttConnected) {
    const int mqttState = mqtt.state();
    setupPortalStatus("MQTT_FAIL:" + String(mqttState));
    if (isMqttAuthenticationReject(mqttState)) {
      handleMqttAuthenticationReject();
    } else {
      handleNonConclusiveEvent();
    }
    printMqttFailure("No se pudo conectar a MQTT");
    return;
  }

  recoveryPolicy.onMqttConnected();
  saveRecoveryState();
  const String subscriptionTopic = shadowDesiredSubscriptionTopic();
  const String otaSubscriptionTopic = otaDesiredSubscriptionTopic();
  mqtt.setBufferSize(512);
  if (!mqtt.subscribe(subscriptionTopic.c_str(), 1) ||
      !mqtt.subscribe(otaSubscriptionTopic.c_str(), 1)) {
    mqtt.disconnect();
    setupPortalStatus("MQTT_SUBSCRIBE_FAIL");
    Serial.println("No se pudo suscribir al topico del dispositivo");
    return;
  }

  if (configNeedsSave && !saveConfig(config)) {
    mqtt.disconnect();
    enterProvisioning();
    setupPortalStatus("ERR_SAVE");
    Serial.println("No se pudo guardar el perfil");
    return;
  }

  configNeedsSave = false;
  readySince = millis();
  mode = Mode::readyDisplay;
  setupPortalStatus("READY:" + WiFi.localIP().toString());
  stopSetupPortal();
  WiFi.mode(WIFI_STA);
  enqueuePersistedAppliedReport();
  retryPendingShadowReport();
  Serial.println("WiFi y MQTT confirmados. IP: " +
                 WiFi.localIP().toString());
}

void pollReadyDisplay() {
  if (WiFi.status() != WL_CONNECTED) {
    handleNonConclusiveEvent();
    enterProvisioning();
    setupPortalStatus("WIFI_FAIL");
    return;
  }
  if (!mqtt.connected()) {
    mode = Mode::verifyingMqtt;
    setupPortalStatus("MQTT_CONNECTING");
    return;
  }
  mqtt.loop();
  if (millis() - readySince < kReadyDisplayMs) return;
  mode = Mode::running;
  Serial.println("Iniciando lecturas y publicacion MQTT");
}

void reconnectWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (wifiLostAt != 0) beginNtpSync();
    wifiLostAt = 0;
    return;
  }
  if (mqtt.connected()) mqtt.disconnect();
  if (wifiLostAt == 0) wifiLostAt = millis();
  if (lastWifiRetryAt == 0 || millis() - lastWifiRetryAt >= kWifiRetryMs) {
    lastWifiRetryAt = millis();
    WiFi.reconnect();
    Serial.println("Reintentando WiFi...");
  }
}

void reconnectMqtt() {
  if (mqtt.connected()) return;
  if (!pollNtpSync()) return;
  if (lastMqttRetryAt != 0 && millis() - lastMqttRetryAt < kMqttRetryMs) return;
  lastMqttRetryAt = millis();
  logHeap("antes_tls");
  mqtt.setServer(config.mqttHost.c_str(), config.mqttPort);
#ifdef ECOTRACK_DEV_PORTAL
  const bool mqttConnected = mqtt.connect(config.deviceId.c_str(),
                                          config.mqttUser.c_str(),
                                          config.mqttPassword.c_str());
#else
  const bool mqttConnected = mqtt.connect(config.deviceId.c_str(),
                                          config.mqttUser.c_str(),
                                          config.mqttPassword.c_str());
#endif
  if (mqttConnected) {
    recoveryPolicy.onMqttConnected();
    saveRecoveryState();
    const String subscriptionTopic = shadowDesiredSubscriptionTopic();
    const String otaSubscriptionTopic = otaDesiredSubscriptionTopic();
    mqtt.setBufferSize(512);
    if (!mqtt.subscribe(subscriptionTopic.c_str(), 1) ||
        !mqtt.subscribe(otaSubscriptionTopic.c_str(), 1)) {
      mqtt.disconnect();
      Serial.println("No se pudo suscribir al topico del dispositivo");
      return;
    }
    enqueuePersistedAppliedReport();
    retryPendingShadowReport();
    logHeap("conectado_tls");
    Serial.println("MQTT reconectado");
  } else {
    if (isMqttAuthenticationReject(mqtt.state())) {
      handleMqttAuthenticationReject();
    } else {
      handleNonConclusiveEvent();
    }
    printMqttFailure("MQTT fallo; reintentando");
  }
}

bool captureTimeIsValid() {
  return ntpReady && time(nullptr) > kValidEpoch;
}

String readingTopic() {
  return "ecotrack/" + config.deviceId + "/lecturas";
}

String readingPayload(float temperatura,
                      float humedad,
                      int luz,
                      uint32_t ts,
                      bool includeTimestamp,
                      bool estimatedTimestamp = false) {
  String payload = "{\"temperatura\":" + String(temperatura, 1);
  payload += ",\"humedad\":" + String(humedad, 1);
  payload += ",\"luminosidad\":" + String(luz);
  if (includeTimestamp) payload += ",\"ts\":" + String(ts);
  if (estimatedTimestamp) payload += ",\"tsEstimado\":true";
  const std::string firmwareField = buildFirmwareField(kFirmwareVersion);
  payload += firmwareField.c_str();
  payload += "}";
  return payload;
}

bool publishBufferedReading(const ReadingBufferEntry& entry) {
  uint32_t ts = 0;
  const bool estimatedTimestamp =
      entry.timeBasis == ReadingTimeBasis::monotonicMillis;
  if (estimatedTimestamp && !hasSyncAnchor) {
    Serial.println("No se publica lectura monotonicamente fechada: falta ancla NTP");
    return false;
  }
  if (!estimateUnixTimestamp(entry, syncAnchorMillis, syncAnchorEpoch, ts)) {
    Serial.println("No se pudo reconstruir el timestamp de la lectura");
    return false;
  }
  const String payload = readingPayload(
      entry.temperatura, entry.humedad, entry.luminosidad, ts, true,
      estimatedTimestamp);
  const String topic = readingTopic();
  if (!mqtt.publish(topic.c_str(), payload.c_str())) {
    Serial.println("No se pudo reenviar la lectura diferida");
    return false;
  }
  Serial.println("Reenviado en " + topic + ": " + payload);
  return true;
}

void discardExpiredBufferedReadings() {
  ReadingBufferEntry oldest{};
  while (readingBuffer.peek(oldest) &&
         isExpiredMonotonicReading(oldest, millis())) {
    readingBuffer.discardFront();
    Serial.println("Lectura monotonicamente fechada descartada: antiguedad mayor a 24 h");
  }
}

void flushBufferedReadings() {
  if (!mqtt.connected() || readingBuffer.empty()) return;
  discardExpiredBufferedReadings();
  if (readingBuffer.empty()) return;
  const size_t published =
      flushReadingBuffer(readingBuffer, kForwardBatchSize, publishBufferedReading);
  if (published > 0) {
    mqtt.loop();
    delay(20);
  } else {
    mqtt.loop();
  }
}

void captureReading() {
  if (lastCaptureAt != 0 && millis() - lastCaptureAt < intervaloCapturaMs) return;
  lastCaptureAt = millis();
  discardExpiredBufferedReadings();
  const float temperatura = dht.readTemperature();
  const float humedad = dht.readHumidity();
  float lux = lightOk ? lightMeter.readLightLevel() : -1;
  if (lux < 0) lux = 0;  // error de lectura o sensor ausente
  // Escala 0-100 (100 = 1000 lux) para mantener el contrato anterior.
  // Si el backend acepta lux, usar: const int luz = static_cast<int>(lux);
  const int luz = constrain(static_cast<int>(lux / 10), 0, 100);
  if (isnan(temperatura) || isnan(humedad)) {
    Serial.println("Error leyendo DHT22");
    return;
  }
  const bool hasValidTime = captureTimeIsValid();
  const ReadingBufferEntry entry = {
      hasValidTime ? static_cast<uint32_t>(time(nullptr)) : millis(),
      temperatura,
      humedad,
      luz,
      hasValidTime ? ReadingTimeBasis::unixEpoch
                   : ReadingTimeBasis::monotonicMillis};
  if (hasValidTime && mqtt.connected() && readingBuffer.empty() &&
      publishBufferedReading(entry)) {
    return;
  }
  if (readingBuffer.full()) {
    Serial.println("Buffer de lecturas lleno: se descartara la lectura mas antigua (FIFO)");
  }
  readingBuffer.push(entry);
}

void pollBootButton() {
  if (digitalRead(BOOT_PIN) != LOW) {
    bootPressedAt = 0;
    bootActionConsumed = false;
    return;
  }
  if (bootPressedAt == 0) bootPressedAt = millis();
  if (!bootActionConsumed && millis() - bootPressedAt >= kBootHoldMs &&
      mode == Mode::running && !otaWork.active) {
    bootActionConsumed = true;
    enterProvisioning();
  }
}

bool verifyRollbackLater() {
  return true;
}

void setup() {
  Serial.begin(115200);
  sntp_set_time_sync_notification_cb(onNtpTimeSync);
  otaStateLoaded = otaState.load();
  if (!otaStateLoaded) {
    Serial.println("No se pudo cargar el estado OTA; OTA deshabilitada");
  } else {
    const esp_partition_t* runningPartition = esp_ota_get_running_partition();
    if (runningPartition == nullptr) {
      Serial.println("No se pudo consultar la particion OTA en ejecucion");
      otaStateLoaded = false;
    } else {
      esp_ota_img_states_t imageState = ESP_OTA_IMG_UNDEFINED;
      const esp_err_t stateResult =
          esp_ota_get_state_partition(runningPartition, &imageState);
      if (stateResult == ESP_OK || stateResult == ESP_ERR_NOT_FOUND) {
        otaImagePendingVerification =
            stateResult == ESP_OK &&
            imageState == ESP_OTA_IMG_PENDING_VERIFY;
        if (otaImagePendingVerification) {
          otaVerificationStartedAt = millis();
        }
        otaBootDecision = decideOtaBoot(
            otaImagePendingVerification,
            kFirmwareVersion,
            otaState.data().pendingFirmware);
#ifdef ECOTRACK_TEST_CRASH_ON_BOOT
        if (otaImagePendingVerification) {
          Serial.println("Prueba OTA: provocando crash en boot pendiente");
          Serial.flush();
          std::abort();
        }
#endif
      } else {
        Serial.printf("No se pudo consultar el estado de la imagen OTA: %d\n",
                      static_cast<int>(stateResult));
        otaStateLoaded = false;
      }
    }
  }
  pinMode(BOOT_PIN, INPUT_PULLUP);
  pinMode(DHTPIN, INPUT_PULLUP);
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  lightOk = lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE);
  if (!lightOk) Serial.println("BH1750 no responde; revisar cableado");
  dht.begin();
  wifiClient.setCACert(kEcotrackCa);
  mqtt.setBufferSize(512);
  mqtt.setSocketTimeout(3);
  mqtt.setCallback(mqttMessageCallback);
  config = defaultConfig();
  if (!loadMqttRecoveryState(recoveryState)) {
    Serial.println("No se pudo cargar el estado de recuperacion");
  }
  String identityError;
  if (!loadFactoryIdentity(config, identityError)) {
    Serial.println("No se pudo cargar identidad de fabrica: " + identityError);
    return;
  }
  const bool saved = loadSavedConfig(config);
  configNeedsSave = !saved;
  uint32_t restoredIntervalSeconds = 10;
  if (loadShadowInterval(restoredIntervalSeconds,
                         shadowAppliedVersion,
                         shadowRejectedVersion,
                         shadowClientId)) {
    intervaloCapturaMs = restoredIntervalSeconds * 1000UL;
  } else {
    intervaloCapturaMs = INTERVALO_CAPTURA_MS;
  }
  const String suffix = String(static_cast<uint32_t>(ESP.getEfuseMac()), HEX);
  apName = "EcoTrack-Setup-" + suffix;
  String error;
  if (saved && validateConfig(config, error)) {
    beginWifi();
  } else {
    enterProvisioning();
  }
}

void loop() {
  if (millis() - lastHeapLogAt >= kHeapLogIntervalMs) {
    lastHeapLogAt = millis();
    logHeap("periodico");
  }
  pollSetupPortal();
  pollBootButton();
  processOtaBootRecovery();
  switch (mode) {
    case Mode::provisioning: break;
    case Mode::connectingWifi: pollConnectingWifi(); break;
    case Mode::verifyingMqtt: pollVerifyingMqtt(); break;
    case Mode::readyDisplay: pollReadyDisplay(); break;
    case Mode::running:
      reconnectWifi();
      if (mode == Mode::running) {
        if (!ntpReady) pollNtpSync();
        if (WiFi.status() == WL_CONNECTED) reconnectMqtt();
        if (mqtt.connected()) {
          mqtt.loop();
          retryPendingShadowReport();
          if (!otaWork.active) flushBufferedReadings();
        }
        if (!otaWork.active) captureReading();
        if (mqtt.connected()) {
          mqtt.loop();
        }
        if (otaWork.active) processOtaWork();
      }
      break;
  }
  delay(10);
}
