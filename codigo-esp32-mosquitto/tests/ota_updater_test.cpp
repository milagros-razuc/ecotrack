#include <algorithm>
#include <cstdint>
#include <cstring>
#include <exception>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

#include "../OtaUpdater.h"

namespace {
int passed = 0;
int failed = 0;

template <typename Test>
void runTest(const char* name, Test test) {
  try {
    test();
    ++passed;
    std::cout << "PASS: " << name << '\n';
  } catch (const std::exception& error) {
    ++failed;
    std::cerr << "FAIL: " << name << ": " << error.what() << '\n';
  }
}

#define REQUIRE(condition) \
  do { \
    if (!(condition)) throw std::runtime_error(#condition); \
  } while (false)

const std::string kExpectedHash(64, 'a');

OtaDesiredDecision downloadJob(uint32_t size = 4) {
  OtaDesiredDecision job;
  job.decision = OtaDecision::Download;
  job.version = 7;
  job.firmware = "1.3.0";
  job.sha256 = kExpectedHash;
  job.size = size;
  return job;
}

class FakeSource final : public OtaDownloadSource {
 public:
  explicit FakeSource(std::vector<uint8_t> bytes,
                      int64_t length,
                      std::vector<std::string>& events)
      : bytes_(std::move(bytes)), length_(length), events_(events) {}

  bool claim(const OtaDesiredDecision&) override {
    events_.push_back("claim");
    now_ += timeOnClaimMs;
    return claimSucceeds;
  }

  bool openDownload(const OtaDesiredDecision&) override {
    events_.push_back("get");
    if (dropHeapAfterGet) heapBytes = OTA_MIN_FREE_HEAP - 1;
    return getSucceeds;
  }

  int64_t contentLength() const override {
    return length_;
  }

  int read(uint8_t* output, size_t capacity) override {
    events_.push_back("read");
    const size_t remaining = bytes_.size() - position_;
    const size_t count = std::min(capacity, remaining);
    if (count == 0) {
      if (!stayConnectedWhenDrained) connected_ = false;
      return 0;
    }
    std::memcpy(output, bytes_.data() + position_, count);
    position_ += count;
    if (dropHeapAfterRead) heapBytes = OTA_MIN_FREE_HEAP - 1;
    return static_cast<int>(count);
  }

  bool connected() override {
    return connected_;
  }

  size_t freeHeapBytes() const override {
    return heapBytes;
  }

  uint32_t nowMs() const override {
    return now_;
  }

  void waitForData() override {
    now_ += waitIncrementMs;
  }

  void close() override {
    events_.push_back("source.close");
    connected_ = false;
  }

  bool claimSucceeds = true;
  bool getSucceeds = true;
  bool stayConnectedWhenDrained = false;
  bool dropHeapAfterGet = false;
  bool dropHeapAfterRead = false;
  size_t heapBytes = OTA_MIN_FREE_HEAP;
  uint32_t timeOnClaimMs = 0;
  uint32_t waitIncrementMs = 1;

 private:
  std::vector<uint8_t> bytes_;
  int64_t length_;
  std::vector<std::string>& events_;
  size_t position_ = 0;
  uint32_t now_ = 0;
  bool connected_ = true;
};

class FakeTarget final : public OtaUpdateTarget {
 public:
  explicit FakeTarget(std::vector<std::string>& events) : events_(events) {}

  bool begin(uint32_t) override {
    events_.push_back("begin");
    begun = true;
    return beginSucceeds;
  }

  size_t write(uint8_t*, size_t size) override {
    events_.push_back("write");
    return writeSucceeds ? size : (size == 0 ? 0 : size - 1);
  }

  bool end(bool evenIfRemaining) override {
    events_.push_back(evenIfRemaining ? "end.true" : "end.false");
    ended = true;
    return endSucceeds;
  }

  void abort() override {
    events_.push_back("abort");
    aborted = true;
  }

  bool beginSucceeds = true;
  bool writeSucceeds = true;
  bool endSucceeds = true;
  bool begun = false;
  bool ended = false;
  bool aborted = false;

 private:
  std::vector<std::string>& events_;
};

class FakeHash final : public OtaSha256 {
 public:
  explicit FakeHash(std::vector<std::string>& events) : events_(events) {}

  void begin() override {
    events_.push_back("hash.begin");
  }

  void add(const uint8_t*, size_t) override {
    events_.push_back("hash.add");
  }

  std::string finishHex() override {
    events_.push_back("hash.finish");
    return digest;
  }

  std::string digest = kExpectedHash;

 private:
  std::vector<std::string>& events_;
};

class FakeStorage final : public OtaStateStorage {
 public:
  explicit FakeStorage(std::vector<std::string>& events) : events_(events) {}

  bool load(OtaStateData& output) override {
    output = stored;
    return true;
  }

  bool save(OtaStateField field, const OtaStateData& data) override {
    const std::string key = otaStateFieldKey(field);
    events_.push_back(std::string("save.") + key);
    if (field == failOnceField) {
      failOnceField = OtaStateField::LastVersion;
      return false;
    }
    switch (field) {
      case OtaStateField::LastVersion:
        stored.lastHandledVersion = data.lastHandledVersion;
        break;
      case OtaStateField::LastResult:
        stored.lastResult = data.lastResult;
        break;
      case OtaStateField::PendingVersion:
        stored.pendingVersion = data.pendingVersion;
        break;
      case OtaStateField::ClientId:
        stored.clientId = data.clientId;
        break;
      case OtaStateField::PendingFirmware:
        stored.pendingFirmware = data.pendingFirmware;
        break;
    }
    return true;
  }

  OtaStateData stored;
  OtaStateField failOnceField = OtaStateField::LastVersion;

 private:
  std::vector<std::string>& events_;
};

OtaUpdateResult run(const OtaDesiredDecision& job,
                    FakeSource& source,
                    FakeTarget& target,
                    FakeHash& hash,
                    FakeStorage& storage) {
  OtaState state(storage);
  return runOtaUpdate(job, 42, source, target, hash, state);
}

size_t eventPosition(const std::vector<std::string>& events,
                     const std::string& event) {
  const auto found = std::find(events.begin(), events.end(), event);
  if (found == events.end()) return events.size();
  return static_cast<size_t>(found - events.begin());
}
}  // namespace

int main() {
  runTest("hash correcto guarda pending antes de Update.end(true)", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(result.success);
    REQUIRE(target.ended);
    REQUIRE(!target.aborted);
    REQUIRE(storage.stored.pendingVersion == 7);
    REQUIRE(storage.stored.clientId == 42);
    REQUIRE(storage.stored.pendingFirmware == "1.3.0");
    REQUIRE(eventPosition(events, "hash.finish") < events.size());
    REQUIRE(eventPosition(events, "hash.finish")
            < eventPosition(events, "save.pendingVersion"));
    REQUIRE(eventPosition(events, "save.pendingFirmware")
            < eventPosition(events, "end.true"));
  });

  runTest("hash distinto aborta y no activa la imagen", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    FakeHash hash(events);
    hash.digest = std::string(64, 'b');
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::HashMismatch);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("bytes recibidos por encima del size abortan como descarga fallida", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 3, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result =
        run(downloadJob(3), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::DownloadFailed);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("conexión cortada antes del size aborta como descarga fallida", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3}, 4, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::DownloadFailed);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("escritura parcial del destino aborta con escritura_fallida", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    target.writeSucceeds = false;
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::WriteFailed);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("Content-Length distinto se rechaza antes de Update.begin", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 3, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::SizeInvalid);
    REQUIRE(!target.begun);
    REQUIRE(!target.ended);
    REQUIRE(!target.aborted);
  });

  runTest("Content-Length ausente se rechaza como tamano_invalido", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, -1, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::SizeInvalid);
    REQUIRE(!target.begun);
  });

  runTest("heap bajo el limite durante la descarga aborta con memoria_insuficiente", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    source.dropHeapAfterRead = true;
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::InsufficientMemory);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("heap bajo tras HTTP evita iniciar Update", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    source.dropHeapAfterGet = true;
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::InsufficientMemory);
    REQUIRE(!target.begun);
    REQUIRE(!target.aborted);
  });

  runTest("heap insuficiente evita claim y Update.begin", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    source.heapBytes = OTA_MIN_FREE_HEAP - 1;
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::InsufficientMemory);
    REQUIRE(eventPosition(events, "claim") == events.size());
    REQUIRE(!target.begun);
  });

  runTest("size mayor al maximo evita claim y Update.begin", [] {
    std::vector<std::string> events;
    FakeSource source({}, 0, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(
        downloadJob(OTA_MAX_IMAGE_BYTES + 1U),
        source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::SizeInvalid);
    REQUIRE(eventPosition(events, "claim") == events.size());
    REQUIRE(!target.begun);
  });

  runTest("claim fallido no abre GET ni Update", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    source.claimSucceeds = false;
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::ClaimFailed);
    REQUIRE(eventPosition(events, "get") == events.size());
    REQUIRE(!target.begun);
  });

  runTest("begin fallido se informa como espacio_insuficiente", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    target.beginSucceeds = false;
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::InsufficientSpace);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("fallo de setPending aborta y no llama Update.end", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    storage.failOnceField = OtaStateField::PendingFirmware;
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::WriteFailed);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
    REQUIRE(!result.pendingCleanupFailed);
    REQUIRE(storage.stored.pendingFirmware.empty());
    REQUIRE(storage.stored.pendingVersion == 0);
    REQUIRE(storage.stored.clientId == 0);
  });

  runTest("fallo de end aborta y limpia el pendiente persistido", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    FakeTarget target(events);
    target.endSucceeds = false;
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::WriteFailed);
    REQUIRE(target.aborted);
    REQUIRE(storage.stored.pendingFirmware.empty());
  });

  runTest("timeout de lectura por falta de progreso aborta la descarga", [] {
    std::vector<std::string> events;
    FakeSource source({}, 4, events);
    source.stayConnectedWhenDrained = true;
    source.waitIncrementMs = OTA_HTTP_READ_TIMEOUT_MS;
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::DownloadFailed);
    REQUIRE(target.aborted);
    REQUIRE(!target.ended);
  });

  runTest("timeout total durante claim evita abrir la descarga", [] {
    std::vector<std::string> events;
    FakeSource source({1, 2, 3, 4}, 4, events);
    source.timeOnClaimMs = OTA_DOWNLOAD_TOTAL_TIMEOUT_MS;
    FakeTarget target(events);
    FakeHash hash(events);
    FakeStorage storage(events);
    const OtaUpdateResult result = run(downloadJob(), source, target, hash, storage);
    REQUIRE(!result.success);
    REQUIRE(result.reason == OtaReason::DownloadFailed);
    REQUIRE(eventPosition(events, "get") == events.size());
    REQUIRE(!target.begun);
  });

  runTest("pending image with saved credentials requires a backend probe", [] {
    REQUIRE(shouldProbeBackendForOta(true, true, false));
  });
  runTest("no pending image does not require an OTA backend probe", [] {
    REQUIRE(!shouldProbeBackendForOta(false, true, false));
  });
  runTest("successful enrollment this boot skips the backend probe", [] {
    REQUIRE(!shouldProbeBackendForOta(true, true, true));
  });
  runTest("missing saved credentials uses the normal enrollment path", [] {
    REQUIRE(!shouldProbeBackendForOta(true, false, false));
  });
  runTest("failed probe remains required until a 200 is verified", [] {
    const bool backendVerifiedThisBoot = false;
    REQUIRE(shouldProbeBackendForOta(true, true, backendVerifiedThisBoot));
  });

  runTest("firmware_invalido solo no genera un reporte", [] {
    const std::string payload =
        "{\"type\":\"firmware_update\",\"version\":8,"
        "\"firmware\":\"1.2.0.4\",\"sha256\":\"" +
        kExpectedHash + "\",\"size\":4}";
    const OtaDesiredDecision decision = decideOtaDesired(payload, 0, "1.2.0");
    REQUIRE(decision.decision == OtaDecision::Reject);
    REQUIRE(decision.reason == OtaReason::FirmwareInvalid);
    REQUIRE(buildOtaDesiredRejectionPayload(decision, payload, "1.2.0").empty());
  });

  runTest("firmware_invalido combinado con size invalido tampoco se reporta", [] {
    const std::string payload =
        "{\"type\":\"firmware_update\",\"version\":8,"
        "\"firmware\":\"1.2\",\"sha256\":\"" +
        kExpectedHash + "\",\"size\":0}";
    const OtaDesiredDecision decision = decideOtaDesired(payload, 0, "1.2.0");
    REQUIRE(decision.decision == OtaDecision::Reject);
    REQUIRE(decision.reason == OtaReason::FirmwareInvalid);
    REQUIRE(buildOtaDesiredRejectionPayload(decision, payload, "1.2.0").empty());
  });

  runTest("el payload rejected nunca se construye con firmware no SemVer", [] {
    const std::string payload =
        "{\"type\":\"firmware_update\",\"version\":8,"
        "\"firmware\":\"no-version\",\"sha256\":\"" +
        kExpectedHash + "\",\"size\":4}";
    const OtaDesiredDecision decision = decideOtaDesired(payload, 0, "1.2.0");
    const std::string report =
        buildOtaDesiredRejectionPayload(decision, payload, "1.2.0");
    REQUIRE(report.empty());
    REQUIRE(report.find("\"firmware\":\"no-version\"") == std::string::npos);
  });

  runTest("tamano_invalido conserva el firmware SemVer recibido en rejected", [] {
    const std::string payload =
        "{\"type\":\"firmware_update\",\"version\":8,"
        "\"firmware\":\"1.3.0\",\"sha256\":\"" +
        kExpectedHash + "\",\"size\":0}";
    const OtaDesiredDecision decision = decideOtaDesired(payload, 0, "1.2.0");
    const std::string report =
        buildOtaDesiredRejectionPayload(decision, payload, "1.2.0");
    REQUIRE(decision.reason == OtaReason::SizeInvalid);
    REQUIRE(report.find("\"firmware\":\"1.3.0\"") != std::string::npos);
    REQUIRE(report.find("\"reason\":\"tamano_invalido\"") != std::string::npos);
  });

  runTest("hash_invalido conserva el firmware SemVer recibido en rejected", [] {
    const std::string payload =
        "{\"type\":\"firmware_update\",\"version\":8,"
        "\"firmware\":\"1.3.0\",\"sha256\":\"BAD\",\"size\":4}";
    const OtaDesiredDecision decision = decideOtaDesired(payload, 0, "1.2.0");
    const std::string report =
        buildOtaDesiredRejectionPayload(decision, payload, "1.2.0");
    REQUIRE(decision.reason == OtaReason::HashInvalid);
    REQUIRE(report.find("\"firmware\":\"1.3.0\"") != std::string::npos);
    REQUIRE(report.find("\"reason\":\"hash_invalido\"") != std::string::npos);
  });

  std::cout << "SUMMARY: " << passed << " passed, " << failed << " failed\n";
  return failed == 0 ? 0 : 1;
}
