import Toybox.Lang;
import Toybox.Test;

//! Sets of an exercise with ids base, base + 1, ..., the first `done` of them ticked.
(:debug)
function sampleSets(base as Number, count as Number, done as Number) as Array {
    var sets = [] as Array;
    for (var i = 0; i < count; i++) {
        sets.add([base + i, i < done ? 1 : 0, "80 kg x 8", 0]);
    }
    return sets;
}

(:debug)
function samplePlan(ack as Number, last as Number, exercises as Array) as Dictionary {
    return { "v" => 2, "day" => 20261228, "ack" => ack, "last" => last, "ex" => exercises };
}

(:test)
function goesThroughTheWorkoutInOrder(logger as Test.Logger) as Boolean {
    var model = new WorkoutModel();
    Test.assertEqual(model.next(), -1);
    Test.assert(model.accept(samplePlan(0, -1, [
        ["Bench", 0, 180, 90, 120, sampleSets(11, 2, 0)],
        ["Row", 0, 60, 90, 45, sampleSets(21, 1, 0)],
    ])));
    Test.assertEqual(model.next(), 0);
    Test.assertEqual(model.following(0), 1);
    Test.assertEqual(model.setId(0, model.setTurn(0)), 11);
    var rest = model.tick(11, 1000, 0);
    Test.assertEqual(rest, WorkoutModel.REST_SET);
    Test.assertEqual(model.restSeconds(rest), 180);
    Test.assertEqual(model.next(), 0);
    // The last set of the exercise: the walk to the next one.
    rest = model.tick(12, 1200, 0);
    Test.assertEqual(rest, WorkoutModel.REST_FINAL);
    Test.assertEqual(model.restSeconds(rest), 120);
    Test.assertEqual(model.next(), 1);
    Test.assertEqual(model.following(1), -1);
    model.tick(21, 1400, 0);
    Test.assertEqual(model.next(), -1);
    return true;
}

(:test)
function comesBackForWhatWasSkipped(logger as Test.Logger) as Boolean {
    var model = new WorkoutModel();
    model.accept(samplePlan(0, 2, [
        ["Bench", 0, 180, 90, 120, sampleSets(11, 3, 0)],
        ["Row", 0, 60, 90, 45, sampleSets(21, 2, 2)],
        ["Curl", 0, 60, 90, 45, sampleSets(31, 2, 2)],
    ]));
    Test.assertEqual(model.next(), 0);
    return true;
}

(:test)
function alternatesInsideASuperset(logger as Test.Logger) as Boolean {
    var model = new WorkoutModel();
    model.accept(samplePlan(0, -1, [
        ["Dips", 7, 180, 75, 120, sampleSets(11, 2, 0)],
        ["Chins", 7, 180, 75, 120, sampleSets(21, 2, 0)],
        ["Squat", 0, 240, 75, 150, sampleSets(31, 1, 0)],
    ]));
    var rest = model.tick(11, 1000, 0);
    Test.assertEqual(rest, WorkoutModel.REST_SUPERSET);
    Test.assertEqual(model.restSeconds(rest), 75);
    Test.assertEqual(model.next(), 1);
    Test.assertEqual(model.following(1), 0);
    model.tick(21, 1100, 0);
    Test.assertEqual(model.next(), 0);
    model.tick(12, 1200, 0);
    Test.assertEqual(model.next(), 1);
    // The second to last exercise's last set finishes the pair.
    Test.assertEqual(model.tick(22, 1300, 0), WorkoutModel.REST_FINAL);
    Test.assertEqual(model.next(), 2);
    return true;
}

(:test)
function keepsATickUntilThePhoneHasIt(logger as Test.Logger) as Boolean {
    var bench = ["Bench", 0, 180, 90, 120, null] as Array;
    var model = new WorkoutModel();
    bench[5] = sampleSets(11, 3, 0);
    model.accept(samplePlan(0, -1, [bench]));
    model.tick(11, 1000, 0);
    model.tick(12, 1000, 0);
    Test.assertEqual(model.pending().size(), 2);
    var first = model.pending()[0][0];
    var second = model.pending()[1][0];
    Test.assert(second > first);
    // A plan from before either got through.
    bench[5] = sampleSets(11, 3, 0);
    model.accept(samplePlan(0, -1, [bench]));
    Test.assertEqual(model.doneCount(0), 2);
    // Only the first has.
    bench[5] = sampleSets(11, 3, 1);
    model.accept(samplePlan(first, 0, [bench]));
    Test.assertEqual(model.doneCount(0), 2);
    Test.assertEqual(model.pending().size(), 1);
    // Both, and the second was un-ticked on the phone.
    bench[5] = sampleSets(11, 3, 1);
    model.accept(samplePlan(second, 0, [bench]));
    Test.assertEqual(model.pending().size(), 0);
    Test.assertEqual(model.doneCount(0), 1);
    return true;
}

(:test)
function takesATickBack(logger as Test.Logger) as Boolean {
    var model = new WorkoutModel();
    model.accept(samplePlan(500, -1, [["Bench", 0, 180, 90, 120, sampleSets(11, 1, 0)], ["Row", 0, 60, 90, 45, sampleSets(21, 1, 0)]]));
    Test.assert(!model.canUndo());
    model.tick(11, 400, 0);
    // Newer than anything the phone has counted, whatever the watch's clock says.
    Test.assertEqual(model.pending()[0][0], 501);
    Test.assertEqual(model.next(), 1);
    model.undo(405);
    Test.assert(!model.canUndo());
    Test.assertEqual(model.next(), 0);
    Test.assertEqual(model.doneCount(0), 0);
    var undo = model.pending()[1];
    Test.assertEqual(undo[0], 502);
    Test.assertEqual(undo[1], 0);
    Test.assertEqual(undo[2], 11);
    return true;
}

(:test)
function picksUpWhereItWasClosed(logger as Test.Logger) as Boolean {
    var model = new WorkoutModel();
    model.restorePending([[900, 1, 11, 900, 0, 20261228], [901, 1, 99, 901, 0, 20261227]] as Array<Array<Number> >);
    model.accept(samplePlan(0, -1, [["Bench", 0, 180, 90, 120, sampleSets(11, 2, 0)]]));
    Test.assertEqual(model.doneCount(0), 1);
    // Yesterday's still has to reach the phone, but is no set of today's.
    Test.assertEqual(model.pending().size(), 2);
    Test.assert(!model.accept({ "v" => 1, "stop" => 1 }));
    Test.assert(!model.accept(null));
    return true;
}
