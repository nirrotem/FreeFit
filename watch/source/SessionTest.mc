import Toybox.Lang;
import Toybox.System;
import Toybox.Test;
import Toybox.Time;
import Toybox.Time.Gregorian;

//! Doesn't run: a test is over within the second.
(:debug)
class StillClock extends Countdown {
    function initialize(model as TimerModel) {
        Countdown.initialize(model);
    }

    function changed() as Void {
    }

    function confirm() as Void {
    }
}

//! The app's parts, wired up as FreeFitApp does, so a test can close it and open it again.
(:debug)
class SampleApp {
    var timer as TimerModel;
    var workout as WorkoutModel;
    var session as Session;

    function initialize() {
        timer = new TimerModel();
        workout = new WorkoutModel();
        var clock = new StillClock(timer);
        var link = new PhoneLink(timer, workout, clock);
        session = new Session(timer, workout, clock, link);
        link.session = session;
        session.restore();
    }
}

(:debug)
function forgetEverything() as Void {
    Store.save("plan", null);
    Store.save("timer", null);
    Store.save("pending", null);
}

(:debug)
function samplePlanOfToday() as Dictionary {
    var now = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
    var plan = samplePlan(0, -1, [["Bench", 0, 180, 90, 120, sampleSets(11, 3, 0)], ["Row", 0, 60, 90, 45, sampleSets(21, 1, 0)]]);
    plan["day"] = (now.year as Number) * 10000 + (now.month as Number) * 100 + (now.day as Number);
    return plan;
}

(:test)
function remembersTheWorkoutWhenReopened(logger as Test.Logger) as Boolean {
    forgetEverything();
    var app = new SampleApp();
    Test.assertEqual(app.workout.size(), 0);
    app.session.planArrived(samplePlanOfToday());
    app.session.press();
    Test.assert(app.session.resting());

    app = new SampleApp();
    Test.assertEqual(app.workout.size(), 2);
    Test.assertEqual(app.workout.name(0), "Bench");
    Test.assertEqual(app.workout.doneCount(0), 1);
    // Still to be told to the phone.
    Test.assertEqual(app.workout.pending().size(), 1);
    Test.assertEqual(app.workout.pending()[0][2], 11);
    Test.assert(app.session.resting());
    var left = app.timer.leftSeconds(System.getTimer());
    Test.assert(left > 170 && left <= 180);
    forgetEverything();
    return true;
}

(:test)
function startsNoRestBetweenExercisesWhenSwitchedOff(logger as Test.Logger) as Boolean {
    forgetEverything();
    var app = new SampleApp();
    var plan = samplePlanOfToday();
    plan["ex"] = [["Bench", 0, 180, 90, 0, sampleSets(11, 2, 1)], ["Row", 0, 60, 90, 0, sampleSets(21, 1, 0)]];
    app.session.planArrived(plan);
    // The last set is ticked with the rest before it still counting.
    app.timer.startHere(Time.now().value(), System.getTimer(), 180, TimerModel.KIND_SINGLE, "Rest", "Time is up", 0);
    Test.assert(app.session.resting());
    app.session.press();
    Test.assertEqual(app.workout.doneCount(0), 2);
    Test.assert(!app.session.resting());
    Test.assertEqual(app.workout.next(), 1);

    app = new SampleApp();
    Test.assert(!app.session.resting());
    forgetEverything();
    return true;
}

(:test)
function remembersATickTakenBack(logger as Test.Logger) as Boolean {
    forgetEverything();
    var app = new SampleApp();
    app.session.planArrived(samplePlanOfToday());
    app.session.press();
    Test.assert(app.session.back());
    Test.assert(!app.session.resting());
    // Nothing left to take back: the button leaves the app.
    Test.assert(!app.session.back());

    app = new SampleApp();
    Test.assertEqual(app.workout.doneCount(0), 0);
    Test.assert(!app.session.resting());
    forgetEverything();
    return true;
}
