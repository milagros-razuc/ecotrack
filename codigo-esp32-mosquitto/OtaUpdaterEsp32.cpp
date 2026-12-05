#include "OtaUpdaterEsp32.h"

#include <algorithm>
#include <string>

#include "EnrollmentClient.h"

namespace {
String otaBaseUrl(const DeviceConfig& config) {
  return "https://" + config.serverHost + ":" +
      String(enrollmentPort());
}

void setOtaHttpTimeouts(HTTPClient& http) {
  http.setConnectTimeout(OTA_HTTP_CONNECT_TIMEOUT_MS);
  http.setTimeout(static_cast<uint16_t>(OTA_HTTP_READ_TIMEOUT_MS));
}

bool extractClaimToken(const String& body, String& token) {
  const int key = body.indexOf("\"token\"");
  if (key < 0) return false;
  const int colon = body.indexOf(':', key + 7);
  if (colon < 0) return false;
  const int openingQuote = body.indexOf('"', colon + 1);
  if (openingQuote < 0) return false;
  const int closingQuote = body.indexOf('"', openingQuote + 1);
  if (closingQuote < 0 || closingQuote - openingQuote != 65) return false;

  token = body.substring(openingQuote + 1, closingQuote);
  for (size_t index = 0; index < token.length(); ++index) {
    const char digit = token[index];
    if (!((digit >= '0' && digit <= '9') ||
          (digit >= 'a' && digit <= 'f'))) {
      token = "";
      return false;
    }
  }
  return true;
}
}  // namespace

bool verifyEnrollmentBackend(const DeviceConfig& config) {
  WiFiClientSecure client;
  configureEnrollmentTls(client);
  HTTPClient http;
  const String url = otaBaseUrl(config) + "/health";
  if (!http.begin(client, url)) return false;
  setOtaHttpTimeouts(http);
  const int status = http.GET();
  http.end();
  return status == 200;
}

Esp32OtaDownloadSource::Esp32OtaDownloadSource(const DeviceConfig& config)
    : config_(config) {}

bool Esp32OtaDownloadSource::claim(const OtaDesiredDecision& job) {
  token_ = "";
  WiFiClientSecure client;
  configureEnrollmentTls(client);
  HTTPClient http;
  const String url = otaBaseUrl(config_) + "/api/firmware/" +
      String(job.firmware.c_str()) + "/claim";
  if (!http.begin(client, url)) return false;
  setOtaHttpTimeouts(http);
  http.addHeader("X-Device-Id", config_.deviceId);
  http.addHeader("X-Device-Secret", config_.deviceSecret);
  const int status = http.POST("");
  if (status != 200) {
    http.end();
    return false;
  }
  const String responseBody = http.getString();
  http.end();
  return extractClaimToken(responseBody, token_);
}

bool Esp32OtaDownloadSource::openDownload(const OtaDesiredDecision& job) {
  if (token_.isEmpty()) return false;
  configureEnrollmentTls(downloadClient_);
  const String url = otaBaseUrl(config_) + "/api/firmware/" +
      String(job.firmware.c_str()) + "/download";
  if (!downloadHttp_.begin(downloadClient_, url)) return false;
  downloadHttpOpen_ = true;
  setOtaHttpTimeouts(downloadHttp_);
  downloadHttp_.addHeader("X-OTA-Token", token_);
  const int status = downloadHttp_.GET();
  if (status != 200) {
    close();
    return false;
  }
  contentLength_ = downloadHttp_.getSize();
  return true;
}

int64_t Esp32OtaDownloadSource::contentLength() const {
  return contentLength_;
}

int Esp32OtaDownloadSource::read(uint8_t* output, size_t capacity) {
  const int available = downloadClient_.available();
  if (available <= 0) return 0;
  const size_t count = std::min(capacity, static_cast<size_t>(available));
  return downloadClient_.read(output, count);
}

bool Esp32OtaDownloadSource::connected() {
  return downloadHttpOpen_ && downloadClient_.connected();
}

size_t Esp32OtaDownloadSource::freeHeapBytes() const {
  return ESP.getFreeHeap();
}

uint32_t Esp32OtaDownloadSource::nowMs() const {
  return millis();
}

void Esp32OtaDownloadSource::waitForData() {
  delay(1);
}

void Esp32OtaDownloadSource::close() {
  if (downloadHttpOpen_) {
    downloadHttp_.end();
    downloadHttpOpen_ = false;
  }
  contentLength_ = -1;
  token_ = "";
}

bool Esp32OtaUpdateTarget::begin(uint32_t size) {
  if (Update.begin(size)) return true;
  Serial.printf("OTA Update.begin fallo: %s\n", Update.errorString());
  return false;
}

size_t Esp32OtaUpdateTarget::write(uint8_t* bytes, size_t size) {
  return Update.write(bytes, size);
}

bool Esp32OtaUpdateTarget::end(bool evenIfRemaining) {
  if (Update.end(evenIfRemaining)) return true;
  Serial.printf("OTA Update.end fallo: %s\n", Update.errorString());
  return false;
}

void Esp32OtaUpdateTarget::abort() {
  Update.abort();
}

void Esp32OtaSha256::begin() {
  builder_.begin();
}

void Esp32OtaSha256::add(const uint8_t* bytes, size_t size) {
  builder_.add(bytes, size);
}

std::string Esp32OtaSha256::finishHex() {
  static const char hex[] = "0123456789abcdef";
  uint8_t digest[SHA2_256_HASH_SIZE];
  builder_.calculate();
  builder_.getBytes(digest);
  std::string value;
  value.reserve(SHA2_256_HASH_SIZE * 2);
  for (uint8_t digit : digest) {
    value.push_back(hex[(digit >> 4) & 0x0f]);
    value.push_back(hex[digit & 0x0f]);
  }
  return value;
}
