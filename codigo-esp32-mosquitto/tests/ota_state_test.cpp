#include <cstddef>
#include <cstdint>
#include <exception>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

#include "../OtaState.h"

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

class MemoryOtaStateStorage final : public OtaStateStorage {
 public:
  bool load(OtaStateData& output) override {
    if (!loadSucceeds) return false;
    output = stored;
    return true;
  }

  bool save(OtaStateField field, const OtaStateData& data) override {
    writes.push_back(field);
    if (failOnWrite != 0 && writes.size() == failOnWrite) return false;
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
  std::vector<OtaStateField> writes;
  std::size_t failOnWrite = 0;
  bool loadSucceeds = true;
};

void seedPending(MemoryOtaStateStorage& storage) {
  storage.stored.pendingVersion = 9;
  storage.stored.clientId = 42;
  storage.stored.pendingFirmware = "1.3.0";
}
}  // namespace

int main() {
  runTest("load recupera version, resultado y campos pendientes", [] {
    MemoryOtaStateStorage storage;
    storage.stored.lastHandledVersion = 8;
    storage.stored.lastResult = OtaResult::Applied;
    seedPending(storage);
    OtaState state(storage);
    REQUIRE(state.load());
    REQUIRE(state.data().lastHandledVersion == 8);
    REQUIRE(state.data().lastResult == OtaResult::Applied);
    REQUIRE(state.data().pendingFirmware == "1.3.0");
    REQUIRE(state.data().pendingVersion == 9);
    REQUIRE(state.data().clientId == 42);
  });
  runTest("fallo de load se propaga como false", [] {
    MemoryOtaStateStorage storage;
    storage.loadSucceeds = false;
    OtaState state(storage);
    REQUIRE(!state.load());
  });
  runTest("setPending escribe version, cliente y firmware en ese orden", [] {
    MemoryOtaStateStorage storage;
    OtaState state(storage);
    REQUIRE(state.setPending(10, 52, "1.4.0"));
    REQUIRE(storage.writes.size() == 3);
    REQUIRE(storage.writes[0] == OtaStateField::PendingVersion);
    REQUIRE(storage.writes[1] == OtaStateField::ClientId);
    REQUIRE(storage.writes[2] == OtaStateField::PendingFirmware);
    REQUIRE(storage.stored.pendingVersion == 10);
    REQUIRE(storage.stored.clientId == 52);
    REQUIRE(storage.stored.pendingFirmware == "1.4.0");
  });
  runTest("clearPending borra firmware antes de version y cliente", [] {
    MemoryOtaStateStorage storage;
    seedPending(storage);
    OtaState state(storage);
    REQUIRE(state.load());
    storage.writes.clear();
    REQUIRE(state.clearPending());
    REQUIRE(storage.writes.size() == 3);
    REQUIRE(storage.writes[0] == OtaStateField::PendingFirmware);
    REQUIRE(storage.writes[1] == OtaStateField::PendingVersion);
    REQUIRE(storage.writes[2] == OtaStateField::ClientId);
    REQUIRE(storage.stored.pendingFirmware.empty());
    REQUIRE(storage.stored.pendingVersion == 0);
    REQUIRE(storage.stored.clientId == 0);
  });
  runTest("markHandled persiste resultado antes de publicar lastVersion", [] {
    MemoryOtaStateStorage storage;
    OtaState state(storage);
    REQUIRE(state.markHandled(11, OtaResult::Applied));
    REQUIRE(storage.writes.size() == 2);
    REQUIRE(storage.writes[0] == OtaStateField::LastResult);
    REQUIRE(storage.writes[1] == OtaStateField::LastVersion);
    REQUIRE(storage.stored.lastResult == OtaResult::Applied);
    REQUIRE(storage.stored.lastHandledVersion == 11);
  });
  runTest("setPending rechaza datos inválidos sin escribir", [] {
    MemoryOtaStateStorage storage;
    OtaState state(storage);
    REQUIRE(!state.setPending(0, 42, "1.3.0"));
    REQUIRE(!state.setPending(1, 0, "1.3.0"));
    REQUIRE(!state.setPending(1, 42, ""));
    REQUIRE(storage.writes.empty());
  });
  runTest("setPending no reemplaza un pendiente existente", [] {
    MemoryOtaStateStorage storage;
    seedPending(storage);
    OtaState state(storage);
    REQUIRE(state.load());
    REQUIRE(!state.setPending(10, 52, "1.4.0"));
    REQUIRE(storage.writes.empty());
  });
  runTest("setPending reemplaza metadatos huérfanos sin firmware pendiente", [] {
    MemoryOtaStateStorage storage;
    storage.stored.pendingVersion = 9;
    storage.stored.clientId = 42;
    OtaState state(storage);
    REQUIRE(state.load());
    REQUIRE(state.setPending(10, 52, "1.4.0"));
    REQUIRE(storage.stored.pendingVersion == 10);
    REQUIRE(storage.stored.clientId == 52);
    REQUIRE(storage.stored.pendingFirmware == "1.4.0");
  });
  runTest("fallo al guardar pendingVersion devuelve false", [] {
    MemoryOtaStateStorage storage;
    storage.failOnWrite = 1;
    OtaState state(storage);
    REQUIRE(!state.setPending(10, 52, "1.4.0"));
    REQUIRE(storage.stored.pendingVersion == 0);
    REQUIRE(storage.stored.pendingFirmware.empty());
  });
  runTest("fallo al guardar clientId devuelve false y no activa firmware", [] {
    MemoryOtaStateStorage storage;
    storage.failOnWrite = 2;
    OtaState state(storage);
    REQUIRE(!state.setPending(10, 52, "1.4.0"));
    REQUIRE(storage.stored.pendingVersion == 10);
    REQUIRE(storage.stored.clientId == 0);
    REQUIRE(storage.stored.pendingFirmware.empty());
  });
  runTest("fallo al guardar pendingFirmware devuelve false y no activa firmware", [] {
    MemoryOtaStateStorage storage;
    storage.failOnWrite = 3;
    OtaState state(storage);
    REQUIRE(!state.setPending(10, 52, "1.4.0"));
    REQUIRE(storage.stored.pendingVersion == 10);
    REQUIRE(storage.stored.clientId == 52);
    REQUIRE(storage.stored.pendingFirmware.empty());
  });
  runTest("fallo al borrar pendingFirmware devuelve false sin borrar metadatos", [] {
    MemoryOtaStateStorage storage;
    seedPending(storage);
    storage.failOnWrite = 1;
    OtaState state(storage);
    REQUIRE(state.load());
    REQUIRE(!state.clearPending());
    REQUIRE(storage.stored.pendingFirmware == "1.3.0");
    REQUIRE(storage.stored.pendingVersion == 9);
    REQUIRE(storage.stored.clientId == 42);
  });
  runTest("fallo al guardar lastVersion devuelve false", [] {
    MemoryOtaStateStorage storage;
    storage.failOnWrite = 2;
    OtaState state(storage);
    REQUIRE(!state.markHandled(11, OtaResult::Applied));
    REQUIRE(storage.stored.lastResult == OtaResult::Applied);
    REQUIRE(storage.stored.lastHandledVersion == 0);
  });
  runTest("namespace y claves Preferences tienen quince caracteres o menos", [] {
    REQUIRE(std::string(kOtaStateNamespace).size() <= 15);
    const OtaStateField keys[] = {
        OtaStateField::LastVersion,
        OtaStateField::LastResult,
        OtaStateField::PendingVersion,
        OtaStateField::ClientId,
        OtaStateField::PendingFirmware,
    };
    for (OtaStateField key : keys) {
      REQUIRE(std::string(otaStateFieldKey(key)).size() <= 15);
    }
  });

  std::cout << "SUMMARY: " << passed << " passed, " << failed << " failed\n";
  return failed == 0 ? 0 : 1;
}
