import Toybox.Lang;
import Toybox.Test;

//! Run by build.sh in the simulator. A phone message, as src/domain/watchMessages.ts writes it.
(:debug)
function sampleMessage(at as Number, ms as Number, steps as Array) as Dictionary {
    return { "v" => 1, "at" => at, "ms" => ms, "name" => "Bear Crawl", "done" => "Next exercise", "steps" => steps };
}

(:test)
function countsARestDown(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    // Half a second is the watch's rounding, so ms = 500 lands exactly on the start.
    var change = model.accept(sampleMessage(1000, 500, [[90, 0, 1, "Rest"]]), 1000, 50000);
    Test.assertEqual(change, TimerModel.CHANGE_STARTED);
    Test.assertEqual(model.leftSeconds(50000), 90);
    Test.assertEqual(model.leftSeconds(50000 + 30000), 60);
    Test.assertEqual(model.label(), "Rest");
    Test.assertEqual(model.advance(50000 + 89000), TimerModel.EVENT_NONE);
    Test.assertEqual(model.advance(50000 + 90010), TimerModel.EVENT_FINISHED);
    Test.assertEqual(model.phase, TimerModel.PHASE_DONE);
    Test.assertEqual(model.doneText, "Next exercise");
    // Announced once.
    Test.assertEqual(model.advance(50000 + 91000), TimerModel.EVENT_NONE);
    return true;
}

(:test)
function joinsPartWay(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    // The message was 30 s on the way: 40 s work, 20 s rest, 40 s work.
    var steps = [[40, 1, 1, "Work 1/2"], [20, 2, 1, "Rest 1/2"], [40, 1, 1, "Work 2/2"]];
    model.accept(sampleMessage(1000, 500, steps), 1030, 7000);
    Test.assertEqual(model.index, 0);
    Test.assertEqual(model.leftSeconds(7000), 10);
    Test.assertEqual(model.advance(7000 + 10020), TimerModel.EVENT_STEP);
    Test.assertEqual(model.label(), "Rest 1/2");
    Test.assertEqual(model.kind(), TimerModel.KIND_REST);
    Test.assertEqual(model.leftSeconds(7000 + 10020), 20);
    return true;
}

(:test)
function silentStepsAndLateOnesDoNotBuzz(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    model.accept(sampleMessage(1000, 500, [[3, 2, 0, "Next: Cobra"], [45, 1, 1, "Cobra"]]), 1000, 0);
    Test.assertEqual(model.advance(3010), TimerModel.EVENT_NONE);
    Test.assertEqual(model.label(), "Cobra");
    // Woke ten seconds after the end.
    Test.assertEqual(model.advance(58000), TimerModel.EVENT_NONE);
    Test.assertEqual(model.phase, TimerModel.PHASE_DONE);
    return true;
}

(:test)
function ignoresOldRepeatedAndForeignMessages(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    var rest = [[60, 0, 1, "Rest"]];
    // Waited on the watch for a month while the app was closed.
    Test.assertEqual(model.accept(sampleMessage(1000, 0, rest), 1000 + 30 * 86400, 0), TimerModel.CHANGE_NONE);
    Test.assertEqual(model.phase, TimerModel.PHASE_IDLE);
    Test.assertEqual(model.accept("hi", 1000, 0), TimerModel.CHANGE_NONE);
    Test.assertEqual(model.accept({ "v" => 2 }, 1000, 0), TimerModel.CHANGE_TOO_NEW);
    Test.assertEqual(model.accept(sampleMessage(1000, 0, rest), 1000, 0), TimerModel.CHANGE_STARTED);
    Test.assertEqual(model.accept(sampleMessage(1000, 0, rest), 1005, 5000), TimerModel.CHANGE_NONE);
    // The next set's rest replaces it.
    Test.assertEqual(model.accept(sampleMessage(1020, 0, rest), 1020, 20000), TimerModel.CHANGE_STARTED);
    return true;
}

(:test)
function stopsAndSurvivesTheClockWrapping(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    // System.getTimer() is 32 bits: five seconds before it wraps to negative.
    var start = 2147483647 - 5000;
    model.accept(sampleMessage(1000, 500, [[60, 0, 1, "Rest"]]), 1000, start);
    Test.assertEqual(model.leftSeconds(start + 10000), 50);
    Test.assertEqual(model.accept({ "v" => 1, "stop" => 1 }, 1010, start + 10000), TimerModel.CHANGE_STOPPED);
    Test.assertEqual(model.phase, TimerModel.PHASE_IDLE);
    // A phone clock ahead of the watch's never adds time.
    model.accept(sampleMessage(2003, 0, [[60, 0, 1, "Rest"]]), 2000, 0);
    Test.assertEqual(model.leftSeconds(0), 60);
    return true;
}

(:test)
function restStartedOnTheWatchOutlivesOldNews(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    model.startHere(2000, 70000, 90, TimerModel.KIND_SINGLE, "Rest", "Time is up", 0);
    Test.assert(model.rest);
    Test.assertEqual(model.leftSeconds(70000), 90);
    // The phone's own message about the same tick, two seconds later.
    var echo = sampleMessage(2000, 0, [[90, 0, 1, "Rest"]]);
    Test.assertEqual(model.accept(echo, 2002, 72000), TimerModel.CHANGE_NONE);
    // A stop and a timer from before it, still under way when the set was ticked.
    Test.assertEqual(model.accept({ "v" => 1, "stop" => 1, "at" => 1990 }, 2002, 72000), TimerModel.CHANGE_NONE);
    Test.assertEqual(model.accept({ "v" => 1, "stop" => 1 }, 2002, 72000), TimerModel.CHANGE_NONE);
    Test.assertEqual(model.accept(sampleMessage(1950, 0, [[180, 0, 1, "Rest"]]), 2002, 72000), TimerModel.CHANGE_NONE);
    Test.assertEqual(model.leftSeconds(72000), 88);
    // The phone's rest is set to another length: that one counts.
    Test.assertEqual(model.accept(sampleMessage(2000, 0, [[120, 0, 1, "Rest"]]), 2002, 72000), TimerModel.CHANGE_STARTED);
    // Stopped on the phone since.
    Test.assertEqual(model.accept({ "v" => 1, "stop" => 1, "at" => 2010 }, 2012, 82000), TimerModel.CHANGE_STOPPED);
    return true;
}

(:test)
function carriesOnAfterTheAppWasClosed(logger as Test.Logger) as Boolean {
    var model = new TimerModel();
    Test.assert(model.saved() == null);
    model.startHere(2000, 70000, 90, TimerModel.KIND_WORK, "Plank", "", 31);
    Test.assert(!model.rest);
    var again = new TimerModel();
    // Half a minute later, and the watch restarted in between.
    Test.assertEqual(again.accept(model.saved(), 2030, 500), TimerModel.CHANGE_STARTED);
    Test.assertEqual(again.set, 31);
    Test.assert(again.local);
    Test.assertEqual(again.leftSeconds(500), 60);
    Test.assertEqual(again.elapsedSeconds(500), 30);
    return true;
}
