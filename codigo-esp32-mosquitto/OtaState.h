#ifndef ECOTRACK_OTA_STATE_H
#define ECOTRACK_OTA_STATE_H

#include <cstdint>
#include <string>

#include "OtaDecision.h"

constexpr char kOtaStateNamespace[] = "otastate";

struct OtaStateData {
  uint32_t lastHandledVersion = 0;
  OtaResult lastResult = OtaResult::None;
  std::string pendingFirmware;
  uint32_t pendingVersion = 0;
  int clientId = 0;
};

enum class OtaStateField {
  LastVersion,
  LastResult,
  PendingVersion,
  ClientId,
  PendingFirmware,
};

inline const char* otaStateFieldKey(OtaStateField field) {
  switch (field) {
    case OtaStateField::LastVersion: return "lastVersion";
    case OtaStateField::LastResult: return "lastResult";
    case OtaStateField::PendingVersion: return "pendingVersion";
    case OtaStateField::ClientId: return "clientId";
    case OtaStateField::PendingFirmware: return "pendingFirmware";
  }
  return "";
}

class OtaStateStorage {
 public:
  virtual ~OtaStateStorage() = default;
  virtual bool load(OtaStateData& output) = 0;
  virtual bool save(OtaStateField field, const OtaStateData& data) = 0;
};

class OtaState {
 public:
  explicit OtaState(OtaStateStorage& storage);

  bool load();
  bool markHandled(uint32_t version, OtaResult result);
  bool setPending(uint32_t version,
                  int clientId,
                  const std::string& firmware);
  bool clearPending();
  const OtaStateData& data() const;

 private:
  OtaStateStorage& storage_;
  OtaStateData data_;
};

#ifdef ARDUINO
class PreferencesOtaStateStorage final : public OtaStateStorage {
 public:
  bool load(OtaStateData& output) override;
  bool save(OtaStateField field, const OtaStateData& data) override;
};
#endif

#endif
