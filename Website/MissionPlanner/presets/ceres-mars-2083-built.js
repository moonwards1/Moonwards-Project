// Ceres → Mars May 2083, built: a Ceres elevator release to a catch on the
// Phobos skyhook, solved — technology and waypoints defined. It falls inside
// the Mars System Traffic Plotter's clock (2080–2098).
//
// A SERIALIZED WORLD (core/world.js's `serialize()` shape), loaded through the
// same deserializeWorld path a share link uses.

export var ceresMars2083BuiltMission = {
	"kind": "moonwards-world",
	"version": 5,
	"jd": 2482643.0842045806,
	"nextStage": 15,
	"stages": [
		{
			"id": "stg-8",
			"moduleId": "equatorial-elevator",
			"params": {
				"body": "Ceres",
				"releaseBaseJd": 2481993.2274696017,
				"rCW": 20469730,
				"releaseHours": 0.42,
				"relAlt": 19045069.538400725,
				"releaseDeg": 359.02
			}
		},
		{
			"id": "stg-1",
			"moduleId": "body-departure-leg",
			"params": {
				"waypoints": [
					{
						"t": 19332,
						"burn": {
							"pro": 0,
							"rad": 0,
							"nrm": 951
						}
					}
				],
				"releaseJd": 2481993.1951397522
			}
		},
		{
			"id": "stg-2",
			"moduleId": "adopted-plan",
			"params": {
				"origin": "Ceres",
				"departure": {
					"r": [
						-347641703239.4961,
						-172980247583.99142,
						57856116688.256805
					],
					"v": [
						5941.666031026055,
						-13914.034991415769,
						-885.370323454315
					],
					"jd": 2481993.4250421217
				},
				"arrival": {
					"body": "Mars",
					"vInf": 7963.330748471429
				},
				"handoffWindowDays": 1,
				"waypoints": []
			}
		},
		{
			"id": "stg-3",
			"moduleId": "transfer-leg",
			"params": {
				"waypoints": [
					{
						"days": 295.4232658296415,
						"burn": {
							"pro": 0.1,
							"rad": -1.71,
							"nrm": -2.61752703794081
						}
					}
				],
				"legDays": 649.7290117428638,
				"destination": "Mars"
			}
		},
		{
			"id": "stg-4",
			"moduleId": "arrival-leg",
			"params": {
				"body": "Mars",
				"waypoints": [
					{
						"t": 60,
						"burn": {
							"pro": 0.2855436676847737,
							"rad": 0.03458648481491869,
							"nrm": 0
						}
					}
				]
			}
		},
		{
			"id": "stg-14",
			"moduleId": "arrival-phobos-skyhook",
			"params": {
				"body": "Mars",
				"footAlt": 260000,
				"topAlt": 6800000
			}
		}
	]
};

export var ceresMars2083BuiltWorkspace = "helio";
