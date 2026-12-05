#ifndef ECOTRACK_OTA_UPDATER_H
#define ECOTRACK_OTA_UPDATER_H

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <string>

#include "OtaState.h"

constexpr uint32_t OTA_HTTP_CONNECT_TIMEOUT_MS = 15000U;
constexpr uint32_t OTA_HTTP_READ_TIMEOUT_MS = 15000U;
constexpr uint32_t OTA_DOWNLOAD_TOTAL_TIMEOUT_MS = 240000U;
constexpr size_t OTA_DOWNLOAD_BLOCK_SIZE = 1024U;

class OtaDownloadSource {
 public:
  virtual ~OtaDownloadSource() = default;
  virtual bool claim(const OtaDesiredDecision& job) = 0;
  virtual bool openDownload(const OtaDesiredDecision& job) = 0;
  virtual int64_t contentLength() const = 0;
  virtual int read(uint8_t* output, size_t capacity) = 0;
  virtual bool connected() = 0;
  virtual size_t freeHeapBytes() const = 0;
  virtual uint32_t nowMs() const = 0;
  virtual void waitForData() = 0;
  virtual void close() = 0;
};

class OtaUpdateTarget {
 public:
  virtual ~OtaUpdateTarget() = default;
  virtual bool begin(uint32_t size) = 0;
  virtual size_t write(uint8_t* bytes, size_t size) = 0;
  virtual bool end(bool evenIfRemaining) = 0;
  virtual void abort() = 0;
};

class OtaSha256 {
 public:
  virtual ~OtaSha256() = default;
  virtual void begin() = 0;
  virtual void add(const uint8_t* bytes, size_t size) = 0;
  virtual std::string finishHex() = 0;
};

struct OtaUpdateResult {
  bool success = false;
  OtaReason reason = OtaReason::DownloadFailed;
  bool pendingCleanupFailed = false;
};

inline std::string buildOtaDesiredRejectionPayload(
    const OtaDesiredDecision& decision,
    const std::string& desiredPayload,
    const std::string& runningFirmware) {
  if (decision.decision != OtaDecision::Reject || !decision.hasReason ||
      decision.reason == OtaReason::FirmwareInvalid) {
    return "";
  }

  std::string firmware = decision.firmware;
  if (firmware.empty() &&
      !parseJsonStringField(desiredPayload, "firmware", firmware)) {
    return "";
  }
  if (!isValidFirmwareVersion(firmware)) return "";
  return buildOtaReportedPayload(
      decision.version, firmware, runningFirmware, decision.reason);
}

inline OtaUpdateResult runOtaUpdate(const OtaDesiredDecision& job,
                                    int clientId,
                                    OtaDownloadSource& source,
                                    OtaUpdateTarget& target,
                                    OtaSha256& sha256,
                                    OtaState& state) {
  if (job.decision != OtaDecision::Download ||
      job.version == 0 || job.version > UINT32_MAX) {
    return {false, OtaReason::VersionInvalid, false};
  }
  if (source.freeHeapBytes() < OTA_MIN_FREE_HEAP) {
    return {false, OtaReason::InsufficientMemory, false};
  }
  if (job.size == 0 || job.size > OTA_MAX_IMAGE_BYTES) {
    return {false, OtaReason::SizeInvalid, false};
  }

  const uint32_t startedAt = source.nowMs();
  const auto elapsed = [](uint32_t start, uint32_t now) {
    return static_cast<uint32_t>(now - start);
  };
  const auto fail = [&](OtaReason reason,
                        bool targetStarted,
                        bool clearPending) {
    if (targetStarted) target.abort();
    source.close();
    const bool cleanupFailed = clearPending && !state.clearPending();
    return OtaUpdateResult{false, reason, cleanupFailed};
  };

  if (!source.claim(job)) {
    source.close();
    return {false, OtaReason::ClaimFailed, false};
  }
  if (elapsed(startedAt, source.nowMs()) >= OTA_DOWNLOAD_TOTAL_TIMEOUT_MS) {
    source.close();
    return {false, OtaReason::DownloadFailed, false};
  }
  if (!source.openDownload(job)) {
    source.close();
    return {false, OtaReason::DownloadFailed, false};
  }
  if (elapsed(startedAt, source.nowMs()) >= OTA_DOWNLOAD_TOTAL_TIMEOUT_MS) {
    source.close();
    return {false, OtaReason::DownloadFailed, false};
  }
  if (!contentLengthMatches(source.contentLength(), job.size)) {
    source.close();
    return {false, OtaReason::SizeInvalid, false};
  }
  if (source.freeHeapBytes() < OTA_MIN_FREE_HEAP) {
    source.close();
    return {false, OtaReason::InsufficientMemory, false};
  }

  bool targetStarted = true;
  if (!target.begin(job.size)) {
    return fail(OtaReason::InsufficientSpace, targetStarted, false);
  }

  sha256.begin();
  uint8_t block[OTA_DOWNLOAD_BLOCK_SIZE];
  uint32_t downloaded = 0;
  uint32_t lastProgressAt = source.nowMs();
  while (downloaded < job.size) {
    uint32_t now = source.nowMs();
    if (elapsed(startedAt, now) >= OTA_DOWNLOAD_TOTAL_TIMEOUT_MS) {
      return fail(OtaReason::DownloadFailed, targetStarted, false);
    }
    if (source.freeHeapBytes() < OTA_MIN_FREE_HEAP) {
      return fail(OtaReason::InsufficientMemory, targetStarted, false);
    }

    const uint32_t remaining = job.size - downloaded;
    const size_t capacity = std::min(
        sizeof(block), static_cast<size_t>(remaining) + 1U);
    const int received = source.read(block, capacity);
    if (received < 0 ||
        static_cast<size_t>(received) > capacity) {
      return fail(OtaReason::DownloadFailed, targetStarted, false);
    }
    now = source.nowMs();
    if (elapsed(startedAt, now) >= OTA_DOWNLOAD_TOTAL_TIMEOUT_MS) {
      return fail(OtaReason::DownloadFailed, targetStarted, false);
    }
    if (received == 0) {
      if (!source.connected()) {
        return fail(OtaReason::DownloadFailed, targetStarted, false);
      }
      if (elapsed(startedAt, now) >= OTA_DOWNLOAD_TOTAL_TIMEOUT_MS ||
          elapsed(lastProgressAt, now) >= OTA_HTTP_READ_TIMEOUT_MS) {
        return fail(OtaReason::DownloadFailed, targetStarted, false);
      }
      source.waitForData();
      continue;
    }
    if (source.freeHeapBytes() < OTA_MIN_FREE_HEAP) {
      return fail(OtaReason::InsufficientMemory, targetStarted, false);
    }
    if (static_cast<uint32_t>(received) > remaining) {
      return fail(OtaReason::DownloadFailed, targetStarted, false);
    }
    if (target.write(block, static_cast<size_t>(received)) !=
        static_cast<size_t>(received)) {
      return fail(OtaReason::WriteFailed, targetStarted, false);
    }
    sha256.add(block, static_cast<size_t>(received));
    downloaded += static_cast<uint32_t>(received);
    lastProgressAt = source.nowMs();
  }

  source.close();
  if (sha256.finishHex() != job.sha256) {
    return fail(OtaReason::HashMismatch, targetStarted, false);
  }
  if (source.freeHeapBytes() < OTA_MIN_FREE_HEAP) {
    return fail(OtaReason::InsufficientMemory, targetStarted, false);
  }
  if (!state.setPending(static_cast<uint32_t>(job.version),
                        clientId,
                        job.firmware)) {
    return fail(OtaReason::WriteFailed, targetStarted, true);
  }
  if (!target.end(true)) {
    return fail(OtaReason::WriteFailed, targetStarted, true);
  }
  return {true, OtaReason::DownloadFailed, false};
}

inline bool shouldProbeBackendForOta(bool imagePendingVerification,
                                     bool hasMqttCredentials,
                                     bool backendVerifiedThisBoot) {
  return imagePendingVerification && hasMqttCredentials &&
      !backendVerifiedThisBoot;
}

#endif
