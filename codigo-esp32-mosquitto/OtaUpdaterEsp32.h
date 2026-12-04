#ifndef ECOTRACK_OTA_UPDATER_ESP32_H
#define ECOTRACK_OTA_UPDATER_ESP32_H

#include <HTTPClient.h>
#include <SHA2Builder.h>
#include <Update.h>
#include <WiFiClientSecure.h>

#include "DeviceConfig.h"
#include "OtaUpdater.h"

bool verifyEnrollmentBackend(const DeviceConfig& config);

class Esp32OtaDownloadSource final : public OtaDownloadSource {
 public:
  explicit Esp32OtaDownloadSource(const DeviceConfig& config);

  bool claim(const OtaDesiredDecision& job) override;
  bool openDownload(const OtaDesiredDecision& job) override;
  int64_t contentLength() const override;
  int read(uint8_t* output, size_t capacity) override;
  bool connected() override;
  size_t freeHeapBytes() const override;
  uint32_t nowMs() const override;
  void waitForData() override;
  void close() override;

 private:
  const DeviceConfig& config_;
  WiFiClientSecure downloadClient_;
  HTTPClient downloadHttp_;
  String token_;
  int64_t contentLength_ = -1;
  bool downloadHttpOpen_ = false;
};

class Esp32OtaUpdateTarget final : public OtaUpdateTarget {
 public:
  bool begin(uint32_t size) override;
  size_t write(uint8_t* bytes, size_t size) override;
  bool end(bool evenIfRemaining) override;
  void abort() override;
};

class Esp32OtaSha256 final : public OtaSha256 {
 public:
  void begin() override;
  void add(const uint8_t* bytes, size_t size) override;
  std::string finishHex() override;

 private:
  SHA256Builder builder_;
};

#endif
